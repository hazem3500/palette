import { fieldControl, fields, syncFields, valueFor, type PanelContext } from "./design-panel.js";
import { handleHeld } from "./design-hold.js";
import { onPage } from "./dom.js";
import type { DesignTarget } from "./design-target.js";

/** The quick bar's fields: fill and radius always, font size on text, gap on flex and grid. */
type Context = Pick<PanelContext, "element" | "begin" | "apply" | "commit" | "cancel">;
type Mode = "float" | "sheet";
type Side = "above" | "below" | "right" | "left";

// The selection's resize handles and readouts reach this far past its edge; the bar keeps clear of them, and of the
// 44px area around each margin handle, which sits up to 12px outside the margin box.
const CLEAR = 36, EDGE = 12;
const sides: Side[] = ["above", "below", "right", "left"];
/** The boxes of the page's visible text near `area`, so the floating bar can keep off them. */
function textBoxes(area: DOMRect) {
  const boxes: DOMRect[] = [], walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), range = document.createRange();
  if (!range.getClientRects) return boxes;
  for (let node = walker.nextNode(), seen = 0; node && seen < 4000; node = walker.nextNode(), seen++) {
    if (!node.nodeValue?.trim()) continue;
    const parent = node.parentElement;
    if (!parent || parent.closest("script,style,noscript")) continue;
    range.selectNodeContents(node);
    for (const box of range.getClientRects()) if (box.width && box.height && box.right > area.left && box.bottom > area.top && box.left < area.right && box.top < area.bottom) boxes.push(box);
  }
  return boxes;
}
const smooth = "cubic-bezier(.22,1,.36,1)";
// Missing matchMedia (jsdom) reads as a calm, wide screen.
const query = (text: string) => globalThis.matchMedia?.(text);
const reduced = query("(prefers-reduced-motion: reduce)"), phone = query("(max-width:520px)");
const calm = () => !reduced || reduced.matches;
const live = import("./live-colors.js").catch(() => null);
const controls = import("./field-controls.js").catch(() => null);

export const quickBarStyles = `.design-quickbar{position:fixed;z-index:8;top:0;left:0;display:flex;align-items:center;gap:4px;box-sizing:border-box;padding:4px;border-radius:10px;background:#0d0d0d;box-shadow:0 0 0 1px #ffffff26,0 10px 30px #0000004d,0 2px 6px #00000033;color:#e9e6e1;font:12px/1.4 -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif;color-scheme:dark;white-space:nowrap;pointer-events:none;transition:opacity .12s ease}.design-quickbar[hidden]{display:none}.design-quickbar>.design-field{flex:none;width:calc(var(--lead,24px) + var(--chars,7)*1ch + 22px);margin-top:0!important}.design-quickbar>.design-field--color{width:112px}.design-quickbar .design-field__label{width:1px!important;height:1px!important;overflow:hidden;clip-path:inset(50%);pointer-events:none}.design-quickbar .design-field:has(.design-field__glyph)>input{padding-left:var(--lead)}.design-quickbar__open{flex:none;display:grid;place-items:center;height:28px;margin-left:2px;padding:0 10px;border:0;border-radius:6px;background:#ffffff0f;color:#e9e6e1;font:inherit;font-size:11px;font-weight:500;cursor:pointer}.design-quickbar__key{flex:none;margin:0 4px 0 2px;padding:0 4px;border-radius:4px;box-shadow:inset 0 0 0 1px #ffffff1f;font:500 10px/16px inherit;font-family:inherit}.design-quickbar__key{display:grid;justify-items:center}.design-quickbar__key:before{content:"F2"}.design-quickbar__key:after{content:"Esc";visibility:hidden}.design-quickbar__key:before,.design-quickbar__key:after{grid-area:1/1}.design-quickbar:focus-within .design-quickbar__key:before{visibility:hidden}.design-quickbar:focus-within .design-quickbar__key:after{visibility:visible}@media (hover:hover) and (pointer:fine){.design-quickbar__open:hover{background:#ffffff1a;color:#fff}}@media (pointer:coarse){.design-quickbar__key{display:none}}.design-quickbar:focus-visible,.design-quickbar :focus-visible{outline:2px solid var(--accent,#bda6ef);outline-offset:2px}.design-quickbar>*{pointer-events:none}.design-quickbar:is([data-armed],[data-mode=sheet]),.design-quickbar:is([data-armed],[data-mode=sheet])>*{pointer-events:auto}.design-quickbar__key,.design-quickbar .design-field__unit{color:#8f8b86}.design-quickbar[data-faded]:not([data-armed],:focus-within)>*{opacity:.6}.design-quickbar[data-mode=sheet]{position:static;flex-wrap:wrap;gap:6px;margin:0 12px 12px;padding:0;background:none;box-shadow:none;border-radius:0;opacity:1}.design-quickbar[data-mode=sheet]>.design-field{flex:1 1 72px;width:auto;height:34px}@media (pointer:coarse){.design-quickbar[data-mode=sheet]>.design-field{height:44px}}.design-quickbar[data-mode=sheet] :is(.design-quickbar__open,.design-quickbar__key){display:none}.design-quickbar[data-mode=sheet]>.design-field--color{flex-basis:120px}.design-quickbar__open[hidden]{display:none}.design-quickbar>.design-field{transition:opacity .12s ease}.design-quickbar[data-upgrading]>.design-field{opacity:0;transition:none}@media (prefers-reduced-motion:reduce){.design-quickbar,.design-quickbar>.design-field{transition:none}}@media (max-width:520px){.design-inspector__heading{touch-action:none}.design-inspector__controls{scroll-padding-bottom:var(--footer)}}@media (max-width:520px) and (pointer:coarse){.design-inspector .design-inspector__back,.design-inspector .design-inspector__close,.design-inspector .design-inspector__fold{min-width:44px;height:44px;-webkit-tap-highlight-color:transparent}}`;

export function createQuickBar(options: { mount: ParentNode; host: Element; signal: AbortSignal; open(): void; leave(): void; setFolded(value: boolean): void }) {
  const bar = document.createElement("div");
  bar.className = "design-quickbar";
  bar.hidden = true;
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Quick edits");
  const open = Object.assign(document.createElement("button"), { type: "button", className: "design-quickbar__open" });
  open.setAttribute("aria-label", "Open the full inspector");
  open.textContent = "Open panel";
  open.addEventListener("click", options.open);
  const key = document.createElement("kbd");
  key.className = "design-quickbar__key";
  key.ariaHidden = "true";
  // Escape steps outward: from a field (after it cancels its edit) to the bar itself, then out to the
  // inspector's heading. Design mode stays open (design-mode.ts); focus never lands on Close.
  bar.tabIndex = -1;
  let cancelled: EventTarget | null = null;
  bar.addEventListener("input", () => { cancelled = null; }, { signal: options.signal });
  bar.addEventListener("focusin", (event) => { if (event.target !== cancelled) cancelled = null; }, { signal: options.signal });
  bar.title = "Quick edits (F2)";
  // The bar owns its Escapes before any page listener (window capture runs first); the field inside still
  // hears a copy that stays in the shadow tree, so it can cancel its edit. An open popup keeps its own.
  addEventListener("keydown", (event) => {
    const path = event.composedPath(), from = path[0];
    if (event.key !== "Escape" || event.isComposing || !path.includes(bar) || bar.querySelector("[aria-expanded=true]")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (from === bar) return options.leave();
    // The first Escape in a field cancels its edit and stays there; the next one steps out to the bar.
    if (from instanceof HTMLElement && from.matches("input,select,textarea") && from !== cancelled) {
      from.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: event.code, bubbles: true, cancelable: true }));
      cancelled = from;
      if ((options.mount as ShadowRoot).activeElement !== from) from.focus({ preventScroll: true });
      fit();
      return;
    }
    cancelled = null;
    // Focus moves before the focus-out that lets the page hide the bar (a hidden bar cannot focus).
    bar.focus({ preventScroll: true });
    fit();
  }, { capture: true, signal: options.signal });
  // The floating bar sits outside the panel in focus order, so Tab past its last field goes on into the
  // inspector's fields and Shift+Tab before its first goes back to the selection; focus never falls to the page.
  const stops = (scope: ParentNode | null | undefined, skip = "") => [...scope?.querySelectorAll<HTMLElement>(`:is(input,button,select,[tabindex]:not([tabindex='-1'])):not(:disabled${skip})`) ?? []]
    .filter(node => node.getClientRects().length);
  bar.addEventListener("keydown", (event) => {
    if (event.key !== "Tab" || bar.dataset.mode !== "float" || event.altKey || event.ctrlKey || event.metaKey) return;
    const all = stops(bar), at = (options.mount as ShadowRoot).activeElement as HTMLElement | null;
    const next = event.shiftKey
      ? (at === bar || at === all[0]) && (options.mount.querySelector<HTMLElement>(".design-geometry__frame") ?? 0)
      : at === all.at(-1) && (firstControl() ?? 0);
    if (next === false) return;
    event.preventDefault();
    if (next && next.getClientRects().length) next.focus({ preventScroll: true });
    else options.leave();
  }, { signal: options.signal });
  const firstControl = () => {
    const panel = options.mount.querySelector(".design-inspector");
    return stops(panel?.querySelector(".design-inspector__controls"))[0] ?? stops(panel, ",.design-inspector__close")[0];
  };
  // And Shift+Tab from that first inspector stop comes back to the bar's last field.
  options.mount.addEventListener("keydown", (event) => {
    const key = event as KeyboardEvent;
    if (key.key !== "Tab" || !key.shiftKey || bar.dataset.mode === "sheet" || key.composedPath()[0] !== firstControl()) return;
    // With the bar hidden it goes back to the selection's outline instead.
    const last = bar.hidden ? null : stops(bar).at(-1), frame = options.mount.querySelector<HTMLElement>(".design-geometry__frame");
    const next = last ?? (frame?.getClientRects().length ? frame : null);
    key.preventDefault();
    if (next) next.focus({ preventScroll: true });
    else options.leave();
  }, { signal: options.signal });
  // F2 with a selection (also inside Frame's viewport) moves into the first field, its value selected; plain Enter
  // already posts a comment. A text field, in the app or in Palette, keeps F2.
  onPage(options.host, "keydown", (event: KeyboardEvent) => {
    const from = event.composedPath()[0] as HTMLElement | undefined;
    if (event.key !== "F2" || event.defaultPrevented || event.isComposing || bar.hidden || !element || !from) return;
    if (from.isContentEditable || from.closest?.("input,textarea,select")) return;
    const first = bar.querySelector<HTMLElement>("[data-property]");
    if (!first) return;
    event.preventDefault();
    first.focus({ preventScroll: true });
    (first as HTMLInputElement).select?.();
  }, { signal: options.signal });
  // On a phone the sheet rises above the on-screen keyboard while a field has focus, never taller than the room left.
  const sheet = () => phone?.matches ? options.mount.querySelector<HTMLElement>(".design-inspector") : null;
  let raised = 0;
  const lift = () => {
    const node = sheet(), vv = window.visualViewport;
    if (!node || dragging) return;
    const now = (options.mount as ShadowRoot).activeElement;
    const typing = vv && now?.matches("input,textarea,select,[contenteditable]");
    raised = typing ? -Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop)) : 0;
    node.style.transform = raised ? `translateY(${raised}px)` : "";
    node.style.maxHeight = typing ? `min(58dvh,560px,${Math.round(vv.height - 2 * EDGE)}px)` : "";
  };
  // The sheet's heading follows the finger: 1:1 the way it can go, rubber-banded the other; a flick or 30px
  // settles it open or folded, a tap toggles it.
  let dragging = false;
  options.mount.addEventListener("pointerdown", (event) => {
    const down = event as PointerEvent, node = sheet(), heading = (down.target as Element).closest?.(".design-inspector__heading");
    if (!node || !heading || down.button || (down.target as Element).closest("button:not(.design-inspector__grab)")) return;
    const folded = node.hasAttribute("data-folded"), gesture = new AbortController();
    let start = down.clientY;
    const signal = AbortSignal.any([gesture.signal, options.signal]);
    let samples: [number, number][] = [[down.timeStamp, start]], dy = 0;
    try { (heading as Element).setPointerCapture(down.pointerId); } catch {}
    const band = (d: number) => 60 * d / (60 + Math.abs(d));
    heading.addEventListener("pointermove", (event) => {
      const move = event as PointerEvent;
      if (!dragging && Math.abs(move.clientY - start) < 6) return;
      // Past the dead zone the sheet follows from the zone's edge, so a fast first move never leaves it trailing.
      if (!dragging) start += Math.sign(move.clientY - start) * 6;
      dragging = true;
      const d = move.clientY - start;
      dy = (folded ? d < 0 : d > 0) ? d : band(d);
      node.style.transition = "none";
      node.style.transform = `translateY(${raised + dy}px)`;
      samples = [...samples.filter(([t]) => move.timeStamp - t < 100), [move.timeStamp, move.clientY]];
    }, { signal });
    heading.addEventListener("pointerup", (event) => {
      gesture.abort();
      const end = event as PointerEvent, d = end.clientY - start, [t0, y0] = samples[0];
      const v = (end.clientY - y0) / Math.max(1, end.timeStamp - t0), toward = folded ? -1 : 1;
      const was = dragging;
      dragging = false;
      settle(node, !was ? !folded : v * toward > .5 || d * toward > 30 ? !folded : folded);
    }, { signal });
    heading.addEventListener("pointercancel", () => { gesture.abort(); dragging = false; settle(node, folded); }, { signal });
  }, { signal: options.signal });
  /** Opens or folds the sheet, gliding its heading from where the finger left it. */
  const settle = (node: HTMLElement, fold: boolean) => {
    const heading = node.querySelector(".design-inspector__heading")!, before = heading.getBoundingClientRect().top;
    node.style.transform = raised ? `translateY(${raised}px)` : "";
    if (fold !== node.hasAttribute("data-folded")) options.setFolded(fold);
    const offset = before - heading.getBoundingClientRect().top;
    if (calm() || !offset) return void (node.style.transition = "");
    node.style.transform = `translateY(${raised + offset}px)`;
    void node.offsetHeight;
    node.style.transition = `transform 250ms ${smooth}`;
    node.style.transform = raised ? `translateY(${raised}px)` : "";
    node.addEventListener("transitionend", () => { if (!dragging) node.style.transition = ""; }, { once: true });
  };
  options.mount.addEventListener("focusin", lift, { signal: options.signal });
  options.mount.addEventListener("focusout", () => setTimeout(lift), { signal: options.signal });
  window.visualViewport?.addEventListener("resize", lift, { signal: options.signal });
  window.visualViewport?.addEventListener("scroll", lift, { signal: options.signal });
  options.mount.append(bar);
  // The floating bar takes presses once the pointer moves on it (or rests there 50ms): a pointer that aims at it
  // engages it at its second move inside, while a single jump onto a page element under it (or a bar that appears
  // under a still pointer) lets the press through, selecting that element. Fingers and focus engage it at once.
  const coarse = query("(pointer:coarse)");
  let dwell: ReturnType<typeof setTimeout> | undefined, entry: [number, number, number] | null = null;
  const engage = (on: boolean) => { clearTimeout(dwell); dwell = undefined; if (bar.hasAttribute("data-armed") !== on) bar.toggleAttribute("data-armed", on); };
  /** Whether a page point lies on the floating bar, armed or not; Design mode outlines nothing under it. */
  const covers = (x: number, y: number) => {
    if (bar.hidden || bar.dataset.mode !== "float") return false;
    const box = bar.getBoundingClientRect();
    return box.width > 0 && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  };
  addEventListener("pointermove", (event) => {
    // A held handle's drag never arms the bar, so its moves skip the bar's layout read.
    if (bar.hidden || bar.dataset.mode !== "float" || coarse?.matches || handleHeld()) return;
    const { clientX: x, clientY: y } = event;
    if (!covers(x, y)) { entry = null; return void (bar.matches(":focus-within") || engage(false)); }
    if (bar.hasAttribute("data-armed")) return;
    if (entry && (entry[0] !== x || entry[1] !== y)) return engage(true);
    entry ??= [x, y, event.timeStamp];
    dwell ??= setTimeout(() => engage(true), 50);
  }, { capture: true, passive: true, signal: options.signal });
  // A press a frame or more after the pointer landed on the bar is aimed at it: it arms the bar and takes the field
  // under it, value selected. A press in the same instant as the jump still selects the page element beneath.
  addEventListener("pointerdown", (event) => {
    if (!entry || event.button || bar.hasAttribute("data-armed") || !covers(event.clientX, event.clientY) || event.timeStamp - entry[2] < 16) return;
    // A picker or menu open over the bar keeps its own presses.
    if ((event.composedPath()[0] as Element).closest?.(":popover-open")) return;
    engage(true);
    const hit = [...bar.querySelectorAll<HTMLElement>(".design-field")].find((node) => {
      const box = node.getBoundingClientRect();
      return event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    })?.querySelector<HTMLInputElement>("input[data-property]");
    if (!hit) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    hit.focus({ preventScroll: true });
    hit.select();
  }, { capture: true, signal: options.signal });
  // A click into a quick field selects its value, as F2 does; a drag still places its own selection.
  let pressed: HTMLInputElement | null = null;
  bar.addEventListener("pointerdown", (event) => {
    const input = (event.target as Element).closest?.("input[data-property]") as HTMLInputElement | null;
    pressed = input && (options.mount as ShadowRoot).activeElement !== input ? input : null;
  });
  bar.addEventListener("pointerup", () => {
    if (pressed && pressed.selectionStart === pressed.selectionEnd) pressed.select();
    pressed = null;
  });
  bar.addEventListener("focusin", () => engage(true));
  bar.addEventListener("focusout", () => { if (!bar.matches(":focus-within")) engage(false); });

  let element: DesignTarget | null = null;
  let at: [number, number] | null = null, side: Side | null = null, motion: Animation | undefined, folding: Animation | undefined;
  // The bar's size and the last placement's inputs: explicit signals (selection, Open panel, resize, upgrade) drop it.
  let size: [number, number] | null = null, openHidden = open.hidden;
  /**
   * The selection's own padding and margin badges, and the frame-size controls, that the bar keeps off, measured at
   * most once a frame. The red measurements to a hovered element come and go with the pointer, so they never count.
   */
  let ruled: DOMRect[] | null = null;
  const rulers = () => ruled ??= (requestAnimationFrame(() => { ruled = null; }), [...options.mount.querySelectorAll<HTMLElement>(".design-spacing__label:not([data-kind=measure]),.frame-bar>:not([hidden])")]
    .map((node) => node.getBoundingClientRect()).filter((box) => box.width || box.height));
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
    bar.append(key, open);
    fit();
    // The fields stay clear until their controls upgrade, then fade in without moving.
    if (!upgraded) bar.dataset.upgrading = "";
    void controls.then((module) => {
      if (element !== context.element) return;
      module?.enhance(bar, context.element);
      fit();
      size = null;
      upgraded = true;
      // The upgraded controls change the bar's width; place it again with its real size.
      if (last) place(...last);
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
  let last: Args | undefined, pending = 0, seen = "", settling = false, arriving = false, placed = "";
  const signature = (hits: DOMRect[]) => hits.map((b) => [b.left, b.top, b.width, b.height].map(Math.round)).join(";");
  /**
   * The rulers draw their badges a frame after the outline, so a placement is checked again after it, but only if they
   * (or the bar's size) changed. A new selection's bar waits, unseen, for that frame and arrives once in its final slot.
   */
  function place(...args: Args) {
    const [rect, move, mode] = args, box = args[4]();
    // Hovering other elements redraws the outlines with the same inputs: nothing to do.
    const inputs = [rect && signature([rect]), mode, open.hidden, size, box && signature([box])].join();
    if (!move && inputs === placed && !bar.hidden) return;
    placed = inputs;
    if (move) settling = true;
    if (move && !at && mode === "float") arriving = true;
    run(...args);
    if (arriving) bar.style.visibility = "hidden";
    // Only a new selection (or a scroll) re-slots; every later placement of the same inputs keeps the bar where it is.
    last = [rect, false, mode, args[3], args[4]];
    pending ||= requestAnimationFrame(() => {
      pending = 0;
      const fresh = settling;
      settling = false;
      // A ruler badge that appears later only dims the bar; just the frame after a new selection may still move it.
      // An arriving bar picks its side afresh, from the new selection's badges rather than the last one's.
      if (arriving) side = null;
      if (last?.[2] === "float" && (arriving || signature(rulers()) !== seen)) run(last[0], fresh, last[2], last[3], last[4]);
      if (!arriving) return;
      arriving = false;
      bar.style.visibility = "";
      if (!bar.hidden && !calm()) arrive();
    });
  }
  // It arrives with a short fade and a 4px drift away from the selection.
  const arrive = () => {
    motion?.cancel();
    const drift = side === "above" ? "0 4px" : side === "below" ? "0 -4px" : side === "right" ? "-4px 0" : "4px 0";
    motion = bar.animate([{ opacity: 0, transform: `translate(${drift})` }, {}], { duration: 160, easing: smooth });
  };
  const fade = (on: boolean) => { if (bar.hasAttribute("data-faded") !== on) bar.toggleAttribute("data-faded", on); };
  function run(rect: DOMRect | null, move: boolean, mode: Mode, mountSheet: (bar: HTMLElement) => void, panel: () => DOMRect | null) {
    if (!element || !rect || !rect.width && !rect.height) return void (bar.hidden = true);
    const wasHidden = bar.hidden;
    bar.hidden = false;
    if (bar.dataset.mode !== mode) {
      bar.dataset.mode = mode;
      at = side = size = null;
      bar.style.translate = "";
      fade(false);
      if (mode === "sheet") mountSheet(bar);
      else if (bar.parentNode !== options.mount) options.mount.append(bar);
    }
    if (mode !== "float") return;
    if (coarse?.matches) engage(true);
    const hits = rulers();
    seen = signature(hits);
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
    // The rulers' badges (halfway along each measured gap) and the frame-size controls are off limits in every slot.
    const clash = (x: number, y: number) => hits.some((b) => x - 4 < b.right && b.left < x + width + 4 && y - 4 < b.bottom && b.top < y + height + 4);
    // Page text and comment pins are avoided too: the bar prefers a slot over empty space and only covers them when
    // every side would. They are measured once per placement, and only near the selection, where the bar can land.
    let busy: DOMRect[] | undefined;
    const around = rect, reach = CLEAR + Math.max(width, height) + EDGE;
    const boxes = () => busy ??= [
      ...textBoxes(new DOMRect(around.left - reach, around.top - reach, around.width + 2 * reach, around.height + 2 * reach)),
      ...[...options.mount.querySelectorAll(".pin,.pin-stack")].map((pin) => pin.getBoundingClientRect()).filter((b) => b.width && b.height),
    ];
    const overlap = (x: number, y: number) => boxes().reduce((sum, b) => sum + Math.max(0, Math.min(x + width, b.right) - Math.max(x, b.left)) * Math.max(0, Math.min(y + height, b.bottom) - Math.max(y, b.top)), 0);
    const covers = (x: number, y: number) => overlap(x, y) > 0;
    // While the selection is unchanged the bar never re-slots: it stays put (kept inside the viewport and off the
    // panel) and a ruler badge on top of it only dims it. Growing into the bar, or a new selection, places it again.
    if (!move && at && !wasHidden) {
      const x = clampX(at[0]), y = clampY(at[1]);
      const near = rect.left - CLEAR < x + width - 1 && x + 1 < rect.right + CLEAR && rect.top - CLEAR < y + height - 1 && y + 1 < rect.bottom + CLEAR;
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
      return clash(...spot) || covers(...spot) ? null : spot;
    };
    // Last resort: slide along the selection's edge, snapping to its start or end.
    const slide = (name: Side): [number, number] | null => {
      if (room[name] < 0) return null;
      const [x, y] = aligned(name), across = name === "above" || name === "below";
      const tries: [number, number][] = across ? [[clampX(rect.left), y], [clampX(rect.right - width), y]] : [[x, clampY(rect.top)], [x, clampY(rect.bottom - height)]];
      return tries.find(([px, py]) => !clash(px, py) && !covers(px, py)) ?? null;
    };
    // Last resort: the spot on this side, clear of badges, that covers the least text and pins. It slides along the
    // selection's edge and backs further away from it, in steps, looking for a gap.
    const bare = (name: Side): [number, number] | null => {
      if (room[name] < 0) return null;
      const across = name === "above" || name === "below", dir = name === "above" || name === "left" ? -1 : 1;
      const [x, y] = aligned(name), span = across ? rect.width + width : rect.height + height, from = across ? rect.left - width : rect.top - height;
      let best: [number, number] | null = null, least = Infinity;
      for (let out = 0; out <= Math.min(room[name], 48); out += 24) for (let along = 0; along <= span; along += 24) {
        const spot: [number, number] = across ? [clampX(from + along), clampY(y + dir * out)] : [clampX(x + dir * out), clampY(from + along)];
        if (clash(...spot)) continue;
        const hidden = overlap(...spot);
        if (hidden < least) [best, least] = [spot, hidden];
      }
      return best;
    };
    const cost = (name: Side) => { const spot = bare(name); return spot ? overlap(...spot) : Infinity; };
    // A scroll keeps the side it has while it is free; otherwise the opposite side is tried first.
    const previous = side;
    const order = side ? [...new Set([side, sides[sides.indexOf(side) ^ 1], ...sides])] : sides;
    if (!side || !free(side)) side = order.find(free) ?? order.find(slide) ?? order.filter(bare).sort((a, b) => cost(a) - cost(b))[0] ?? sides.reduce((best, name) => room[name] > room[best] ? name : best);
    const [x, y] = free(side) ?? slide(side) ?? bare(side) ?? aligned(side);
    const from = at;
    write(x, y);
    fade(clash(x, y));
    if (!calm() && !arriving && (!from || side !== previous)) arrive();
  }

  return {
    element: bar,
    render,
    place,
    hide() { last = undefined; arriving = false; bar.style.visibility = ""; bar.hidden = true; fade(false); },
    covers,
    /** Folds or unfolds the docked panel (`change` flips it), easing its height; reduced motion snaps. */
    fold(panel: HTMLElement, change: () => void) {
      // A new fold cancels the one in flight and eases on from the height that one had reached.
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
    sync(dirty: (control: Element) => boolean, only?: ReadonlySet<string>) { if (element) { syncFields(bar, dirty, only); if (!only) fit(); } },
    open,
    first: () => bar.querySelector<HTMLElement>("[data-property]"),
    destroy() { clearTimeout(dwell); cancelAnimationFrame(pending); motion?.cancel(); folding?.cancel(); bar.remove(); },
  };
}
