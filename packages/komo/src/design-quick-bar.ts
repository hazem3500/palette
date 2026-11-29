import { fieldControl, fields, syncFields, valueFor, type PanelContext } from "./design-panel.js";
import { onPage } from "./dom.js";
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

export const quickBarStyles = `.design-quickbar{position:fixed;z-index:8;top:0;left:0;display:flex;align-items:center;gap:6px;box-sizing:border-box;padding:6px;border-radius:12px;background:#0d0d0d;box-shadow:0 0 0 1px #ffffff1a,0 8px 28px #0006;color:#e9e6e1;font:12px/1.4 -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif;color-scheme:dark;white-space:nowrap;pointer-events:none}.design-quickbar:not([data-faded])>*{pointer-events:auto}.design-quickbar[hidden]{display:none}.design-quickbar>.design-field{flex:none;width:calc(var(--lead,24px) + var(--chars,7)*1ch + 22px);margin-top:0!important}.design-quickbar>.design-field--color{width:112px}.design-quickbar .design-field__label{width:1px!important;height:1px!important;overflow:hidden;clip-path:inset(50%);pointer-events:none}.design-quickbar .design-field:has(.design-field__glyph)>input{padding-left:var(--lead)}.design-quickbar__open{flex:none;display:grid;place-items:center;height:28px;padding:0 10px;border:0;border-radius:7px;background:#ffffff0f;color:#e9e6e1;font:inherit;font-size:11px;font-weight:500;cursor:pointer}@media (hover:hover) and (pointer:fine){.design-quickbar__open:hover{background:#ffffff1a;color:#fff}}.design-quickbar:focus-visible,.design-quickbar :focus-visible{outline:2px solid var(--accent,#bda6ef);outline-offset:2px}.design-quickbar[data-mode=sheet]{position:static;flex-wrap:wrap;margin:0 12px 12px;padding:0;background:none;box-shadow:none;border-radius:0}.design-quickbar[data-mode=sheet]>.design-field{flex:1 1 72px;width:auto;height:34px}@media (pointer:coarse){.design-quickbar[data-mode=sheet]>.design-field{height:44px}}.design-quickbar[data-mode=sheet] .design-quickbar__open{display:none}.design-quickbar[data-mode=sheet]>.design-field--color{flex-basis:120px}.design-quickbar__open[hidden]{display:none}.design-quickbar,.design-quickbar>.design-field{transition:opacity .12s ease}.design-quickbar[data-faded]{opacity:.35}.design-quickbar[data-upgrading]>.design-field{opacity:0;transition:none}@media (prefers-reduced-motion:reduce){.design-quickbar,.design-quickbar>.design-field{transition:none}}@media (max-width:520px) and (pointer:coarse){.design-inspector .design-inspector__back,.design-inspector .design-inspector__close,.design-inspector .design-inspector__fold{min-width:44px;height:44px;-webkit-tap-highlight-color:transparent}}:host(.light) .design-quickbar{background:#fff;box-shadow:0 0 0 1px #0000001a,0 8px 28px #0000001f;color:#1f1d1b;color-scheme:light}:host(.light) .design-quickbar[data-mode=sheet]{background:none;box-shadow:none}:host(.light) .design-quickbar .design-field{background:#0000000a;color:#6f6b66}@media (hover:hover) and (pointer:fine){:host(.light) .design-quickbar .design-field:hover{box-shadow:inset 0 0 0 1px #0000001f}}:host(.light) .design-quickbar .design-field:focus-within{box-shadow:inset 0 0 0 1px #8b6ff0}:host(.light) .design-quickbar .design-field>input:not([type=color]){color:#1f1d1b}:host(.light) .design-quickbar .design-field__unit{color:#8a8580}:host(.light) .design-quickbar__open{background:#0000000a;color:#1f1d1b}@media (hover:hover) and (pointer:fine){:host(.light) .design-quickbar__open:hover{background:#00000014;color:#000}}`;

export function createQuickBar(options: { mount: ParentNode; host: Element; signal: AbortSignal; open(): void; leave(): void }) {
  const bar = document.createElement("div");
  bar.className = "design-quickbar";
  bar.hidden = true;
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Quick edits");
  const open = Object.assign(document.createElement("button"), { type: "button", className: "design-quickbar__open" });
  open.setAttribute("aria-label", "Open the full inspector");
  open.textContent = "Open panel";
  open.addEventListener("click", options.open);
  // Escape steps outward: from a field (after it cancels its edit) to the bar itself, then out to the
  // inspector's heading. Design mode stays open (design-mode.ts); focus never lands on Close.
  bar.tabIndex = -1;
  bar.title = "Quick edits (F2)";
  bar.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.isComposing || bar.querySelector("[aria-expanded=true]")) return;
    const inField = event.target !== bar;
    setTimeout(() => { fit(); if (inField) bar.focus({ preventScroll: true }); else options.leave(); });
  }, true);
  // The bar owns its Escapes: the host page's key listeners never see them.
  bar.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.isComposing) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  });
  // F2 on the focused selection (also inside Frame's viewport) moves into the first field; plain Enter already posts a comment.
  onPage(options.host, "keydown", (event: KeyboardEvent) => {
    const from = event.composedPath()[0] as Element | undefined;
    if (event.key !== "F2" || event.defaultPrevented || event.isComposing || bar.hidden || !from) return;
    // Only the selection frame (or Frame's viewport document) hands F2 over; an editable target in the app keeps it.
    if (!from.closest?.(".design-geometry__frame")) return;
    const first = bar.querySelector<HTMLElement>("[data-property]");
    if (!first) return;
    event.preventDefault();
    first.focus({ preventScroll: true });
  }, { signal: options.signal });
  // On a phone the folded sheet rises above the on-screen keyboard while a field has focus.
  const lift = () => {
    const sheet = matchMedia("(max-width:520px)").matches ? options.mount.querySelector<HTMLElement>(".design-inspector") : null, vv = window.visualViewport;
    if (!sheet) return;
    const now = (options.mount as ShadowRoot).activeElement;
    const typing = now?.matches("input,textarea,select,[contenteditable]");
    sheet.style.transform = vv && typing ? `translateY(${-Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop))}px)` : "";
  };
  options.mount.addEventListener("focusin", lift, { signal: options.signal });
  options.mount.addEventListener("focusout", () => setTimeout(lift), { signal: options.signal });
  window.visualViewport?.addEventListener("resize", lift, { signal: options.signal });
  window.visualViewport?.addEventListener("scroll", lift, { signal: options.signal });
  options.mount.append(bar);

  let element: DesignTarget | null = null;
  let at: [number, number] | null = null, side: Side | null = null, motion: Animation | undefined, folding: Animation | undefined;
  // The bar's size and the last placement's inputs: explicit signals (selection, Open panel, resize, upgrade) drop it.
  let size: [number, number] | null = null, openHidden = open.hidden;
  /** The rulers' guides and badges the bar keeps off. */
  const rulers = () => [...options.mount.querySelectorAll<HTMLElement>(".design-spacing__line,.design-spacing__label")]
    .map((node) => node.getBoundingClientRect()).filter((box) => box.width || box.height);
  addEventListener("resize", () => { size = null; }, { signal: options.signal });

  /** Each field is as wide as its value and unit need. */
  const fit = () => {
    for (const field of bar.querySelectorAll<HTMLElement>(".design-field:not(.design-field--color)")) {
      const input = field.querySelector("input"), unit = field.querySelector(".design-field__unit");
      const chars = String(Math.max(3, input?.value.length ?? 3) + (unit?.textContent?.length ?? 0) + 2);
      if (field.style.getPropertyValue("--chars") !== chars) { field.style.setProperty("--chars", chars); size = null; }
    }
  };
  bar.addEventListener("input", fit);
  bar.addEventListener("change", fit);
  let shown = "", upgraded = false;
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
    // The fields stay clear until their controls upgrade, then fade in without moving.
    if (!upgraded) bar.dataset.upgrading = "";
    void controls.then((module) => {
      if (element !== context.element) return;
      module?.enhance(bar, context.element);
      fit();
      size = null;
      upgraded = true;
      requestAnimationFrame(() => { if (element === context.element) delete bar.dataset.upgrading; });
    });
    const color = [...bar.querySelectorAll<HTMLElement>(".design-field--color")];
    void live.then((module) => { if (element === context.element) module?.liveColors(color, context.element, valueFor); });
  }

  /**
   * Above the selection, else below, else beside it, clear of its handles. Edits that resize the
   * selection leave the bar where it is (`move` false); a new selection, a scroll or a resize moves it.
   * It also stays off the docked inspector (`panel`), keeping to the page side of it.
   */
  type Args = [DOMRect | null, boolean, Mode, (bar: HTMLElement) => void, () => DOMRect | null];
  let last: Args | undefined, pending = 0, seen = "";
  const signature = (hits: DOMRect[]) => hits.map((b) => [b.left, b.top, b.width, b.height].map(Math.round)).join(";");
  /** The rulers draw their badges a frame after the outline, so a placement is checked again after it, but only if they changed. */
  function place(...args: Args) {
    last = args;
    run(...args);
    pending ||= requestAnimationFrame(() => {
      pending = 0;
      if (!last) return;
      const hits = rulers();
      if (signature(hits) !== seen) run(...last, hits);
    });
  }
  const fade = (on: boolean) => { if (bar.hasAttribute("data-faded") !== on) bar.toggleAttribute("data-faded", on); };
  function run(rect: DOMRect | null, move: boolean, mode: Mode, mountSheet: (bar: HTMLElement) => void, panel: () => DOMRect | null, hits = rulers()) {
    seen = signature(hits);
    if (!element || !rect || !rect.width && !rect.height) return void (bar.hidden = true);
    const wasHidden = bar.hidden;
    bar.hidden = false;
    if (bar.dataset.mode !== mode) {
      bar.dataset.mode = mode;
      at = side = size = null;
      bar.style.translate = "";
      if (mode === "sheet") mountSheet(bar);
      else if (bar.parentNode !== options.mount) options.mount.append(bar);
    }
    if (mode !== "float") return;
    if (open.hidden !== openHidden) { openHidden = open.hidden; size = null; }
    size ??= [bar.offsetWidth, bar.offsetHeight];
    const [width, height] = size;
    const root = document.documentElement, box = panel();
    let vw = Math.min(innerWidth, root.clientWidth || innerWidth), start = 0;
    const vh = Math.min(innerHeight, root.clientHeight || innerHeight);
    if (box?.width) {
      if (box.left > vw / 2) vw = Math.min(vw, box.left);
      else if (box.right < vw / 2) start = box.right;
    }
    const clamp = (value: number, min: number, max: number) => Math.round(Math.min(Math.max(value, min), Math.max(min, max)));
    const clampX = (x: number) => clamp(x, start + EDGE, vw - width - EDGE), clampY = (y: number) => clamp(y, EDGE, vh - height - EDGE);
    const write = (x: number, y: number) => {
      if (at && at[0] === x && at[1] === y) return;
      at = [x, y];
      bar.style.translate = `${x}px ${y}px`;
    };
    // The rulers' guides and badges (halfway along each measured gap) are off limits in every slot.
    const clash = (x: number, y: number) => hits.some((b) => x - 4 < b.right && b.left < x + width + 4 && y - 4 < b.bottom && b.top < y + height + 4);
    // While the selection is unchanged the bar never re-slots: it stays put (kept inside the viewport and off the
    // panel) and a ruler badge on top of it only dims it. Growing into the bar, or a new selection, places it again.
    if (!move && at && !wasHidden) {
      const x = clampX(at[0]), y = clampY(at[1]);
      const near = rect.left - CLEAR < x + width && x < rect.right + CLEAR && rect.top - CLEAR < y + height && y < rect.bottom + CLEAR;
      if (!near) {
        write(x, y);
        return fade(clash(x, y));
      }
      side = null;
    }
    // The margin handles sit in the margin box; keep clear of that too.
    const style = styleOf(element);
    const margin = (edge: string) => Math.max(0, parseFloat(style.getPropertyValue(`margin-${edge}`)) || 0);
    rect = new DOMRect(rect.left - margin("left"), rect.top - margin("top"), rect.width + margin("left") + margin("right"), rect.height + margin("top") + margin("bottom"));
    const room: Record<Side, number> = {
      above: rect.top - CLEAR - height - EDGE,
      below: vh - rect.bottom - CLEAR - height - EDGE,
      right: vw - rect.right - CLEAR - width - EDGE,
      left: rect.left - start - CLEAR - width - EDGE,
    };
    const aligned = (name: Side): [number, number] => [
      clampX(name === "right" ? rect.right + CLEAR : name === "left" ? rect.left - CLEAR - width : rect.left),
      clampY(name === "above" ? rect.top - CLEAR - height : name === "below" ? rect.bottom + CLEAR : rect.top),
    ];
    const free = (name: Side): [number, number] | null => {
      if (room[name] < 0) return null;
      const spot = aligned(name);
      return clash(...spot) ? null : spot;
    };
    // Last resort: slide along the selection's edge, snapping to its start or end.
    const slide = (name: Side): [number, number] | null => {
      if (room[name] < 0) return null;
      const [x, y] = aligned(name), across = name === "above" || name === "below";
      const tries: [number, number][] = across ? [[clampX(rect.left), y], [clampX(rect.right - width), y]] : [[x, clampY(rect.top)], [x, clampY(rect.bottom - height)]];
      return tries.find(([px, py]) => !clash(px, py)) ?? null;
    };
    // A scroll keeps the side it has while it is free; otherwise the opposite side is tried first.
    const previous = side;
    const order = side ? [...new Set([side, sides[sides.indexOf(side) ^ 1], ...sides])] : sides;
    if (!side || !free(side)) side = order.find(free) ?? order.find(slide) ?? sides.reduce((best, name) => room[name] > room[best] ? name : best);
    const [x, y] = free(side) ?? slide(side) ?? aligned(side);
    const from = at;
    write(x, y);
    fade(clash(x, y));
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
    hide() { last = undefined; bar.hidden = true; fade(false); },
    /** Folds or unfolds the docked panel (`change` flips it), easing its height; reduced motion snaps. */
    fold(panel: HTMLElement, change: () => void) {
      // A new fold cancels the one in flight and measures from the settled height.
      const from = panel.getBoundingClientRect().height;
      folding?.cancel();
      folding = undefined;
      panel.style.overflow = "";
      change();
      const to = panel.offsetHeight;
      if (calm() || from === to) return;
      panel.style.overflow = "hidden";
      const run = folding = panel.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: 200, easing: smooth });
      run.onfinish = run.oncancel = () => { if (folding === run) { folding = undefined; panel.style.overflow = ""; } };
    },
    sync(dirty: (control: Element) => boolean) { if (element) { syncFields(bar, dirty); fit(); } },
    open,
    first: () => bar.querySelector<HTMLElement>("[data-property]"),
    destroy() { cancelAnimationFrame(pending); motion?.cancel(); folding?.cancel(); bar.remove(); },
  };
}
