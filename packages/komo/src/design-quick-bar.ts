import { fieldControl, fields, syncFields, valueFor, type PanelContext } from "./design-panel.js";
import type { DesignTarget } from "./design-target.js";

/** The quick bar's fields: fill and radius always, font size on text, gap on flex and grid. */
type Context = Pick<PanelContext, "element" | "begin" | "apply" | "commit" | "cancel">;
type Mode = "float" | "sheet";
type Side = "above" | "below" | "right" | "left";

// The selection's resize handles and readouts reach this far past its edge; the bar keeps clear of them.
const CLEAR = 20, EDGE = 12;
const sides: Side[] = ["above", "below", "right", "left"];
const smooth = "cubic-bezier(.22,1,.36,1)";
const calm = () => typeof matchMedia !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches;
const live = import("./live-colors.js").catch(() => null);
const controls = import("./field-controls.js").catch(() => null);

export const quickBarStyles = `.design-quickbar{position:fixed;z-index:8;top:0;left:0;display:flex;align-items:center;gap:6px;box-sizing:border-box;padding:6px;border-radius:12px;background:#0d0d0d;box-shadow:0 0 0 1px #ffffff1a,0 8px 28px #0006;color:#e9e6e1;font:12px/1.4 -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif;color-scheme:dark;white-space:nowrap;pointer-events:none}.design-quickbar>*{pointer-events:auto}.design-quickbar[hidden]{display:none}.design-quickbar>.design-field{flex:none;width:calc(var(--lead,24px) + var(--chars,3)*1ch + 22px);margin-top:0!important}.design-quickbar>.design-field--color{width:112px}.design-quickbar__open svg{display:block}.design-quickbar .design-field__label{width:1px!important;height:1px!important;overflow:hidden;clip-path:inset(50%);pointer-events:none}.design-quickbar .design-field:has(.design-field__glyph)>input{padding-left:var(--lead)}.design-quickbar__open{flex:none;display:grid;place-items:center;height:28px;padding:0 10px;border:0;border-radius:7px;background:#ffffff0f;color:#e9e6e1;font:inherit;font-size:11px;font-weight:500;cursor:pointer}.design-quickbar__open:hover{background:#ffffff1a;color:#fff}.design-quickbar :focus-visible{outline:2px solid var(--accent,#bda6ef);outline-offset:2px}.design-quickbar[data-mode=sheet]{position:static;flex-wrap:wrap;margin:0 12px 12px;padding:0;background:none;box-shadow:none;border-radius:0}.design-quickbar[data-mode=sheet]>.design-field{flex:1 1 72px;width:auto;height:34px}@media (pointer:coarse){.design-quickbar[data-mode=sheet]>.design-field{height:44px}}.design-quickbar[data-mode=sheet] .design-quickbar__open{width:34px;height:34px;padding:0;flex:none}@media (pointer:coarse){.design-quickbar[data-mode=sheet] .design-quickbar__open{width:44px;height:44px}}.design-quickbar[data-mode=sheet]>.design-field--color{flex-basis:120px}.design-quickbar[data-mode=sheet] .design-quickbar__open{margin-left:auto}.design-quickbar__open[hidden]{display:none}:host(.light) .design-quickbar{background:#fff;box-shadow:0 0 0 1px #0000001a,0 8px 28px #0000001f;color:#1f1d1b;color-scheme:light}:host(.light) .design-quickbar[data-mode=sheet]{background:none;box-shadow:none}:host(.light) .design-quickbar .design-field{background:#0000000a;color:#6f6b66}:host(.light) .design-quickbar .design-field:hover{box-shadow:inset 0 0 0 1px #0000001f}:host(.light) .design-quickbar .design-field:focus-within{box-shadow:inset 0 0 0 1px #8b6ff0}:host(.light) .design-quickbar .design-field>input:not([type=color]){color:#1f1d1b}:host(.light) .design-quickbar .design-field__unit{color:#8a8580}:host(.light) .design-quickbar__open{background:#0000000a;color:#1f1d1b}:host(.light) .design-quickbar__open:hover{background:#00000014;color:#000}`;

export function createQuickBar(options: { mount: ParentNode; open(): void; leave(): void }) {
  const bar = document.createElement("div");
  bar.className = "design-quickbar";
  bar.hidden = true;
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Quick edits");
  const open = Object.assign(document.createElement("button"), { type: "button", className: "design-quickbar__open" });
  open.setAttribute("aria-label", "Open the full inspector");
  const label = (sheet: boolean) => {
    if (sheet) open.innerHTML = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5l4-3 4 3M3 9l4 3 4-3"/></svg>';
    else open.textContent = "Open panel";
  };
  label(false);
  open.addEventListener("click", options.open);
  // Design mode marks Escape handled before it gets here, so only composing and an open popover hold it back.
  // Escape lets a field cancel its edit first, then hands focus back to the canvas; Design mode
  // stays open (design-mode.ts). Arrows step values, so Tab moves between the bar's controls.
  bar.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.isComposing || bar.querySelector("[aria-expanded=true]")) return;
    setTimeout(options.leave);
  }, true);
  options.mount.append(bar);

  let element: DesignTarget | null = null;
  let at: [number, number] | null = null, side: Side | null = null, motion: Animation | undefined;

  /** Each field is as wide as its value and unit need. */
  const fit = () => {
    for (const field of bar.querySelectorAll<HTMLElement>(".design-field:not(.design-field--color)")) {
      const input = field.querySelector("input"), unit = field.querySelector(".design-field__unit");
      field.style.setProperty("--chars", String(Math.max(2, (input?.value.length ?? 2) + (unit?.textContent?.length ?? 0) + 1)));
    }
  };
  bar.addEventListener("input", fit);
  bar.addEventListener("change", fit);
  let shown = "";
  // One live computed style per selection serves render and place.
  let computed: CSSStyleDeclaration | null = null;
  const styleOf = (target: DesignTarget) => computed && element === target ? computed : (computed = getComputedStyle(target));
  function render(context: Context | null) {
    if (!context) {
      element = null;
      shown = "";
      bar.replaceChildren();
      return void (bar.hidden = true);
    }
    if (context.element !== element) computed = null;
    const style = computed && element === context.element ? computed : (computed = getComputedStyle(context.element));
    const text = !!context.element.textContent?.trim();
    const flex = /flex|grid/.test(style.display);
    const properties = ["background-color", "border-radius", ...(text ? ["font-size"] : []), ...(flex ? ["gap"] : [])];
    // A redraw of the same selection keeps its controls (sync updates their values) and its place.
    if (context.element === element && properties.join() === shown) return;
    if (context.element !== element) at = side = null;
    element = context.element;
    shown = properties.join();
    bar.replaceChildren();
    for (const property of properties) {
      const field = fields.find((field) => field.property === property)!;
      bar.append(fieldControl({ ...field, wide: false }, context));
    }
    bar.append(open);
    fit();
    void controls.then((module) => { if (element === context.element) module?.enhance(bar, context.element); });
    const color = [...bar.querySelectorAll<HTMLElement>(".design-field--color")];
    void live.then((module) => { if (element === context.element) module?.liveColors(color, context.element, valueFor); });
  }

  /**
   * Above the selection, else below, else beside it, clear of its handles. Edits that resize the
   * selection leave the bar where it is (`move` false); a new selection, a scroll or a resize moves it.
   * It also stays off the docked inspector (`panel`), keeping to the page side of it.
   */
  function place(rect: DOMRect | null, move: boolean, mode: Mode, mountSheet: (bar: HTMLElement) => void, panel?: DOMRect | null) {
    if (!element || !rect || !rect.width && !rect.height) return void (bar.hidden = true);
    const wasHidden = bar.hidden;
    bar.hidden = false;
    if (bar.dataset.mode !== mode) {
      bar.dataset.mode = mode;
      label(mode === "sheet");
      at = side = null;
      bar.style.translate = "";
      if (mode === "sheet") mountSheet(bar);
      else if (bar.parentNode !== options.mount) options.mount.append(bar);
    }
    if (mode !== "float") return;
    // An edit that grows the selection leaves the bar put unless it now reaches the selection.
    if (!move && at && !wasHidden) {
      const near = rect.left - CLEAR < at[0] + bar.offsetWidth && at[0] < rect.right + CLEAR && rect.top - CLEAR < at[1] + bar.offsetHeight && at[1] < rect.bottom + CLEAR;
      if (!near) return;
      side = null;
    }
    // The margin handles sit in the margin box; keep clear of that too.
    const style = styleOf(element);
    const margin = (edge: string) => Math.max(0, parseFloat(style.getPropertyValue(`margin-${edge}`)) || 0);
    rect = new DOMRect(rect.left - margin("left"), rect.top - margin("top"), rect.width + margin("left") + margin("right"), rect.height + margin("top") + margin("bottom"));
    const width = bar.offsetWidth, height = bar.offsetHeight;
    const root = document.documentElement;
    let vw = Math.min(innerWidth, root.clientWidth || innerWidth), start = 0;
    const vh = Math.min(innerHeight, root.clientHeight || innerHeight);
    if (panel?.width) {
      if (panel.left > vw / 2) vw = Math.min(vw, panel.left);
      else if (panel.right < vw / 2) start = panel.right;
    }
    const room: Record<Side, number> = {
      above: rect.top - CLEAR - height - EDGE,
      below: vh - rect.bottom - CLEAR - height - EDGE,
      right: vw - rect.right - CLEAR - width - EDGE,
      left: rect.left - start - CLEAR - width - EDGE,
    };
    // A scroll keeps the side it has while it fits, so the bar travels with the selection.
    const previous = side;
    if (!side || room[side] < 0) side = sides.find((name) => room[name] >= 0) ?? sides.reduce((best, name) => room[name] > room[best] ? name : best);
    const clamp = (value: number, min: number, max: number) => Math.round(Math.min(Math.max(value, min), Math.max(min, max)));
    const x = clamp(side === "right" ? rect.right + CLEAR : side === "left" ? rect.left - CLEAR - width : rect.left, start + EDGE, vw - width - EDGE);
    const y = clamp(side === "above" ? rect.top - CLEAR - height : side === "below" ? rect.bottom + CLEAR : rect.top, EDGE, vh - height - EDGE);
    const from = at;
    at = [x, y];
    bar.style.translate = `${x}px ${y}px`;
    if (calm() || from && side === previous) return;
    motion?.cancel();
    // It arrives with a short fade and a 4px drift away from the selection.
    const drift = side === "above" ? "0 4px" : side === "below" ? "0 -4px" : side === "right" ? "-4px 0" : "4px 0";
    motion = bar.animate([{ opacity: 0, transform: `translate(${drift})` }, {}], { duration: 160, easing: smooth });
  }

  return {
    element: bar,
    render,
    place,
    hide() { bar.hidden = true; },
    sync(dirty: (control: Element) => boolean) { if (element) { syncFields(bar, dirty); fit(); } },
    open,
    first: () => bar.querySelector<HTMLElement>("[data-property]"),
    destroy() { motion?.cancel(); bar.remove(); },
  };
}
