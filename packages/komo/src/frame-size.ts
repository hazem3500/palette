import { forget } from "./storage-keys.js";
import type { textEntry } from "./dom.js";
import type { FrameView, frameView as placeView } from "./review-layout.js";
import type { onFrame } from "./frame-target.js";
import type { Shortcut } from "./shortcuts.js";

type Box = { left: number; top: number; width: number; height: number };
type Size = [number, number];
/** A chosen viewport: the browser window, the space beside the comments, or a fixed size. */
type Choice = Size | "window" | "available";
export type FrameSizeControls = {
  /** Place the logical viewport in the box, both in page CSS pixels; `window` is the window's size. */
  view(box: Box, window: number[]): FrameView;
  /** True when a remembered size or zoom differs from the default, the window at Fit. */
  sized: boolean;
  /** The reviewer wants a simulated viewport (only offered when the host enables it). */
  readonly separate: boolean;
  /** The chosen size is the browser window's own, where the page in place already lays out for real. */
  readonly fitsWindow: boolean;
  /**
   * The simulated viewport's state: showing the page in its own viewport, loading,
   * or showing the page itself because it can't, with the reason shown in the bar.
   */
  status(state: { active: boolean; loading?: boolean; reason?: string }): void;
  /** Follow the frame in its box, in window pixels; null hides the controls. */
  update(box: Box | null, zoom?: number): void;
  destroy(): void;
};

export const FRAME_PRESETS: Array<[string, number, number]> = [
  ["Wide", 1440, 900],
  ["Laptop", 1280, 800],
  ["Tablet", 768, 1024],
  ["Mobile", 390, 844],
];
// Restored and typed sizes stay within sane viewports.
const LIMITS = [[240, 3840], [240, 2160]];
/** Remembered sizes carry this version; anything older predates the window-at-Fit default. */
const VERSION = 2;
// Keep the Frame controls at their usual level while the menu opens above the Design quick bar.
const css = `.frame-size{position:absolute;inset:0;pointer-events:none;font-size:12px;font-weight:500;line-height:1;color:#d6d3ce}.frame-size>*{pointer-events:auto;position:fixed;z-index:3}.frame-size [hidden]{display:none}.frame-bar,.frame-custom{display:flex;align-items:center;gap:6px}.frame-size button,.frame-size input,.frame-menu{font:inherit;color:inherit;background:#1c1c1c;border:1px solid #ffffff14;border-radius:8px;height:28px;padding:0 10px;cursor:pointer}.frame-size button:hover{background:#262626}.frame-size :focus-visible{outline:2px solid var(--accent,#bda6ef);outline-offset:1px}.frame-size [aria-checked=true]{background:#ffffff1f;color:#f1efeb}.frame-menu{display:grid;z-index:9;height:auto;min-width:200px;padding:4px;border:0;border-radius:10px;background:#232323;box-shadow:0 0 0 1px #ffffff14,0 12px 32px #0008;font-size:11px;cursor:auto}.frame-menu>button{display:flex;gap:12px;padding:0 8px;border:0;background:none}.frame-menu>button>span{margin-left:auto}.frame-menu>button::after{content:"";width:7px;height:3.5px;align-self:center;margin:-3px 3px 0 0;border:solid #0000;border-width:0 0 1.5px 1.5px;rotate:-45deg}.frame-menu>[aria-checked=true]::after{border-color:#bda6ef}.frame-size .frame-menu>[aria-checked=true]{background:none}.frame-size span,.frame-readout,.frame-custom{color:#898680;font-variant-numeric:tabular-nums}.frame-custom{gap:4px;padding:4px 4px 2px;border-top:1px solid #ffffff0d}.frame-custom input{width:64px;padding:0 6px;cursor:text}.frame-handle{width:10px;margin-left:-5px;cursor:ew-resize;touch-action:none}.frame-corner{width:18px;height:18px;margin:-9px 0 0 -9px;cursor:nwse-resize;touch-action:none}.frame-handle::after,.frame-corner::after{content:'';position:absolute;left:3px;top:calc(50% - 20px);width:4px;height:40px;border-radius:2px;background:#ffffff40}.frame-corner::after{inset:4px;width:auto;height:auto;background:none;border:solid #ffffff59;border-width:0 2px 2px 0;border-radius:0 0 4px 0}.frame-handle:hover::after,.frame-handle[data-active]::after{background:var(--accent,#bda6ef)}.frame-corner:hover::after,.frame-corner[data-active]::after{border-color:var(--accent,#bda6ef)}.frame-readout{padding:5px 8px;border-radius:6px;background:#1c1c1cf2;color:#f1efeb}.frame-scroll{box-sizing:border-box;touch-action:none}.frame-scroll[data-axis=y]{width:12px}.frame-scroll[data-axis=x]{height:12px}.frame-thumb{position:absolute;border-radius:4px;background:#2a2a2ad9;box-shadow:0 0 0 1px #ffffff2e}.frame-scroll[data-axis=y] .frame-thumb{left:3px;right:3px}.frame-scroll[data-axis=x] .frame-thumb{top:3px;bottom:3px}.frame-scroll:hover .frame-thumb,.frame-scroll:focus-visible .frame-thumb,.frame-thumb[data-active]{background:#3a3a3af2;box-shadow:0 0 0 1px #ffffff59}.frame-hand{cursor:grab;touch-action:none}.frame-hand[data-grabbing]{cursor:grabbing}.frame-hint{display:flex;align-items:center;gap:8px;box-sizing:border-box;padding:4px 4px 4px 12px;border:1px solid #ffffff14;border-radius:10px;background:#1c1c1cf2;box-shadow:0 8px 24px #0006;line-height:1.35}.frame-hint span{color:#d6d3ce}.frame-size .frame-hint-close{width:28px;padding:0;border:0;background:none;color:#898680;font-size:16px}.frame-bar{gap:2px;white-space:nowrap;pointer-events:none;container-type:inline-size}.frame-bar>*{flex:none;pointer-events:auto}.frame-size .frame-size-trigger{display:flex;align-items:center;gap:0;padding-right:9px;font-variant-numeric:tabular-nums}.frame-name{margin-right:4px}.frame-at{margin:0 4px}.frame-size-trigger span{color:inherit}.frame-size-trigger::after{content:"";width:5px;height:5px;margin:-3px 0 0 9px;border:solid;border-width:0 1.5px 1.5px 0;rotate:45deg;opacity:.6}@container (max-width:240px){.frame-name,.frame-at,.frame-scale{display:none}}.frame-note{position:relative;display:flex;align-items:center}.frame-loading:not(:empty){padding:0 6px}.frame-bar .frame-info{flex:none;width:22px;height:22px;padding:0;border:0;border-radius:6px;background:none;color:#898680}.frame-bar .frame-info:hover{background:#ffffff12;color:#f1efeb}.frame-info::before{content:"i";display:inline-grid;place-items:center;width:12px;height:12px;border:1.2px solid;border-radius:50%;font:italic 600 9px/1 Georgia,serif}.frame-size .frame-tip{position:absolute;z-index:1;top:calc(100% + 8px);left:0;width:260px;padding:10px;border-radius:10px;background:#191819;box-shadow:0 0 0 1px #ffffff1a,0 12px 40px #0008;color:#e9e6e1;font-weight:400;line-height:1.45;white-space:normal;opacity:0;visibility:hidden;transition:opacity .15s}.frame-info:is(:hover,:focus-visible)+.frame-tip{opacity:1;visibility:visible}.frame-bar [data-reason] .frame-info{color:#f3c27a}.frame-sep{height:1px;margin:4px 0;background:#ffffff0d}.frame-heading{padding:6px 8px 2px;color:#898680;font-size:10px}.frame-menu>.frame-sim{position:relative;display:grid;gap:3px;width:0;min-width:100%;height:auto;margin-top:4px;padding:8px 32px 8px 8px;text-align:left;line-height:1.3;white-space:normal}.frame-sim::before{content:"";position:absolute;top:8px;right:8px;width:14px;height:14px;box-sizing:border-box;border:1.5px solid #ffffff59;border-radius:4px;transition:background-color .15s,border-color .15s}.frame-sim[aria-checked=true]::before{border-color:var(--accent,#bda6ef);background:var(--accent,#bda6ef)}.frame-menu>.frame-sim::after{position:absolute;top:12px;right:11.5px;margin:0}.frame-menu>.frame-sim[aria-checked=true]::after{border-color:#1c1c1c}.frame-sim>b{font-weight:inherit}.frame-menu>.frame-sim>span{margin:0;font-weight:400;color:#a19d96}`;

const element = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  attributes: Record<string, string> = {},
  text = "",
) => {
  const node = document.createElement(tag);
  node.className = className;
  for (const [name, value] of Object.entries(attributes))
    node.setAttribute(name, value);
  node.textContent = text;
  return node;
};
const place = (node: HTMLElement, left: number, top: number, height?: number) =>
  Object.assign(node.style, {
    left: `${left}px`,
    top: `${top}px`,
    height: height === undefined ? "" : `${height}px`,
  });
const clamp = (value: number, axis = 0) =>
  Math.round(Math.min(LIMITS[axis][1], Math.max(LIMITS[axis][0], value)));

/**
 * The reviewer's remembered choice, or the default (the window at Fit) for
 * nothing stored, unreadable values and entries from before versioning, which
 * kept implicit sizes from the old Fit default.
 */
export function readFrameSize(raw: string | null): { size: Choice; actual: boolean; inPlace?: boolean } {
  try {
    const stored = JSON.parse(raw ?? "null");
    if (stored?.v !== VERSION) return { size: "window", actual: false };
    const size: Choice =
      stored.size === "available"
        ? "available"
        : Array.isArray(stored.size) && stored.size.length === 2 && stored.size.every(Number.isFinite)
          ? [clamp(stored.size[0]), clamp(stored.size[1], 1)]
          : "window";
    // Whether the reviewer turned Simulate real viewport off (true) or on, when they chose; otherwise the host's default applies.
    return { size, actual: stored.actual === true, ...(typeof stored.inPlace === "boolean" ? { inPlace: stored.inPlace } : {}) };
  } catch {
    return { size: "window", actual: false };
  }
}
/**
 * What to remember for an explicit choice; null for the default, so it is never
 * pinned. `inPlace` records the reviewer's Simulate real viewport choice (true for off), when they made one.
 */
export const frameSizeRecord = (size: Choice, actual: boolean, inPlace?: boolean) =>
  size === "window" && !actual && inPlace === undefined
    ? null
    : JSON.stringify({ v: VERSION, size: size === "window" ? null : size, actual, ...(inPlace === undefined ? {} : { inPlace }) });
/** Keep a pan offset inside what the frame has beyond the stage. */
export const clampPan = (pan: number[], range: number[]) =>
  pan.map((value, axis) => Math.round(Math.min(range[axis], Math.max(0, value)))) as Size;
/** A wheel event's travel in CSS pixels; Shift turns a vertical wheel horizontal. */
export function wheelTravel(event: Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode" | "shiftKey">, page: number[]): Size {
  const unit = (axis: number) => (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? page[axis] : 1);
  const travel: Size = [event.deltaX * unit(0), event.deltaY * unit(1)];
  return event.shiftKey && !travel[0] ? [travel[1], 0] : travel;
}
/**
 * True when a scroller between `node` and the document can still move by the
 * delta: the page's own scrollers go first, and the stage pans at their end.
 */
export function scrollsFirst(node: Node | null, dx: number, dy: number): boolean {
  const can = (overflow: string, delta: number, position: number, size: number, client: number) =>
    !!delta && /auto|scroll|overlay/.test(overflow) && size > client + 1 && (delta > 0 ? position + client < size - 1 : position > 0);
  for (
    let element = (node?.nodeType === 1 ? node : node?.parentElement) as Element | null | undefined;
    element && element !== element.ownerDocument.body && element !== element.ownerDocument.documentElement;
    element = element.parentElement ?? ((element.getRootNode() as ShadowRoot).host as Element | undefined)
  ) {
    const style = getComputedStyle(element);
    if (
      can(style.overflowX, dx, element.scrollLeft, element.scrollWidth, element.clientWidth) ||
      can(style.overflowY, dy, element.scrollTop, element.scrollHeight, element.clientHeight)
    )
      return true;
  }
  return false;
}
/**
 * The pan that keeps `point` (window pixels) over the same page point when a
 * fitted view switches to 100%: `from` is the fitted view, `box` the stage.
 */
export const anchoredPan = (
  point: { x: number; y: number },
  from: { left: number; top: number; scale: number },
  box: { left: number; top: number },
): Size => [
  box.left + (point.x - from.left) / from.scale - point.x,
  box.top + (point.y - from.top) / from.scale - point.y,
];
const dimensions = ([width, height]: number[]) =>
  `${Math.round(width)} × ${Math.round(height)}`;

/**
 * Frame size controls: presets, a custom size, edge handles and Fit / 100%.
 * They own the chosen size, remembered under `key`, and call `apply` when it changes.
 */
export function mountFrameSize(
  root: ShadowRoot,
  /** The visible frame: the page root itself, or the simulated viewport iframe's port. */
  surface: () => HTMLElement,
  key: string,
  /** Re-layout; `toggled` when the reviewer turned Simulate real viewport on or off. */
  apply: (toggled: boolean, allowShell: boolean) => void,
  // Passed in, so this chunk does not pull the eager layout module into a shared chunk.
  frameView: typeof placeView,
  /**
   * The simulated viewport is offered (frame.mode "iframe"), starting in this mode (frame.defaultMode)
   * until the reviewer chooses. Without it the page itself is always shown: a remembered choice is
   * ignored, but kept, so it applies again if the host turns the simulated viewport back on.
   */
  viewport: false | "iframe" | "transform" = false,
  hooks: {
    /** The frame panned: move it and what follows it, without a full layout. */
    pan?(): void;
    designActive?(): boolean;
    /** A point (window pixels) to keep in view when switching to 100%, e.g. the selection. */
    anchor?(): { x: number; y: number } | null;
    /** Listens in Frame's viewport iframe too; passed in, like frameView, so this chunk shares no module with core. */
    onFrame?: typeof onFrame;
    /** Palette's own shortcuts: Fit and 100% yield to one configured on the same key. */
    shortcuts?: Record<string, Shortcut | null>;
    /** Single-copy simulated viewport (frame.shell): turning it on reloads into Palette's shell, with no second copy. */
    shell?: boolean;
    /** Palette's text-entry test, so Fit and 100% pause while typing. */
    textEntry?: typeof textEntry;
  } = {},
): FrameSizeControls {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    /* Storage is blocked: use the default, the window at Fit. */
  }
  const restored = readFrameSize(raw);
  let { size, actual } = restored;
  // The implicit Design zoom is temporary. Keep the review zoom until the user picks one.
  let zoomChosen = size !== "window" || actual;
  const actualSize = () => actual || (!zoomChosen && size === "window" && !!hooks.designActive?.());
  let chosen = restored.inPlace !== undefined;
  let separate = !!viewport && (chosen ? !restored.inPlace : viewport === "iframe");
  let state: { active: boolean; loading?: boolean; reason?: string } = { active: false };
  let current: FrameView | null | undefined;
  // Only the reviewer's own choices are remembered: a preset, a custom size, a drag,
  // an arrow-key resize or the zoom. Choosing the default forgets the entry.
  const choice = () => (viewport ? (chosen ? !separate : undefined) : restored.inPlace);
  const remember = () => {
    try {
      const record = frameSizeRecord(size, actual, choice());
      if (record) localStorage.setItem(key, record);
      else forget(localStorage, key);
    } catch {
      /* Keep the size for this session when storage is blocked. */
    }
  };
  // An old or unreadable entry is dropped, so it can't come back.
  if (raw !== null && raw !== frameSizeRecord(size, actual, choice())) remember();
  // 100% larger than the stage pans like a design tool; these are page pixels past the stage's edge.
  let pan: Size = [0, 0];
  let range: Size = [0, 0];
  let pointer: { x: number; y: number } | null = null, fromStart = false;
  const change = (next: Choice, zoom: boolean, persist = true, own = separate, allowShell = false) => {
    // Fit to 100% keeps the selection, or the point last under the pointer, where it was.
    // (The page itself only: the viewport iframe's port scrolls itself and starts at the frame's top-left.)
    if (zoom && current && current.scale < 1 && lastBox && !state.active && !fromStart) {
      const point = hooks.anchor?.() ?? pointer ?? {
        x: current.left + (current.width * current.scale) / 2,
        y: current.top + (current.height * current.scale) / 2,
      };
      pan = anchoredPan(point, current, { left: lastBox.left / lastZoom, top: lastBox.top / lastZoom });
    } else if (!zoom || fromStart) pan = [0, 0];
    fromStart = false;
    size = next;
    actual = zoom;
    const toggled = own !== separate || (own && !!state.reason && !state.active);
    separate = own;
    apply(toggled, allowShell);
    if (persist) remember();
  };
  const layer = element("div", "frame-size");
  const style = element("style", "", {}, css);
  const bar = element("div", "frame-bar", {
    role: "toolbar",
    "aria-label": "Frame size",
  });
  // One trigger names the size and zoom, e.g. "Tablet 768 × 1024 · 64%"; a narrow bar keeps only the size.
  const trigger = element("button", "frame-size-trigger", {
    type: "button",
    "aria-haspopup": "menu",
    "aria-expanded": "false",
  });
  const sizeName = element("span", "frame-name");
  const sizeText = element("span", "");
  const scale = element("span", "frame-scale");
  trigger.append(sizeName, sizeText, element("span", "frame-at", {}, "·"), scale);
  // An info icon beside it says why the page itself keeps the window's breakpoints, or why the
  // simulated viewport couldn't load.
  const note = element("span", "frame-note", { hidden: "" });
  const info = element("button", "frame-info", { type: "button" });
  const tip = element("span", "frame-tip", { role: "tooltip", "aria-hidden": "true" });
  // The second sentence points at the Simulate real viewport row, so only when the menu has it.
  const windowTip = `Uses window size.${viewport ? " Use Simulate real viewport." : ""}`;
  // While the simulated viewport loads, a short word stands in for the icon.
  const loading = element("span", "frame-loading", { role: "status" });
  note.append(loading, info, tip);
  bar.append(trigger, note);
  const menu = element("div", "frame-menu", {
    role: "menu",
    "aria-label": "Frame size",
    hidden: "",
  });
  const choices: Array<[name: string, label: string, choice: Choice]> = [
    ["Desktop", "Your window", "window"],
    ["Available", "Available space", "available"],
    ...FRAME_PRESETS.map(
      ([name, width, height]) => [name, `${name} ${width}`, [width, height]] as [string, string, Size],
    ),
  ];
  const readouts: HTMLElement[] = [];
  const items = choices.map(([, label, choice]) => {
    const item = element("button", "", {
      type: "button",
      role: "menuitemradio",
    });
    const readout = element("span", "", {}, typeof choice === "string" ? "" : dimensions(choice));
    readouts.push(readout);
    item.append(label, readout);
    item.addEventListener("click", () => {
      close();
      change(choice, actualSize(), true, separate, true);
    });
    return item;
  });
  const custom = element("form", "frame-custom", {
    "aria-label": "Custom size",
  });
  const fields = ["Width", "Height"].map((label, index) =>
    element("input", "", {
      "aria-label": label,
      inputmode: "numeric",
      type: "number",
      min: String(LIMITS[index][0]),
      max: String(LIMITS[index][1]),
      required: "",
    }),
  );
  custom.append(
    fields[0],
    "×",
    fields[1],
    element("button", "", { type: "submit" }, "Set"),
  );
  custom.addEventListener("submit", (event) => {
    event.preventDefault();
    close();
    change([clamp(+fields[0].value), clamp(+fields[1].value, 1)], actualSize(), true, separate, true);
  });
  // Zoom: Fit and 100%, with their keys (⇧1 and ⇧0, as in design tools).
  const zoomKeys: Shortcut[] = ["1", "0"].map((key) => ({ key, shift: true, alt: false, ctrl: false, meta: false, label: `Shift+${key}` }));
  const zooms = (["Fit", "100%"] as const).map((label, index) => {
    const item = element("button", "", { type: "button", role: "menuitemradio", "aria-keyshortcuts": zoomKeys[index].label }, label);
    // Keycaps as Palette draws them elsewhere (⇧ on Apple platforms).
    const keys = element("span", "palette-kbd", { "aria-hidden": "true", "data-variant": "surface" });
    for (const cap of [/mac|iphone|ipad/i.test(navigator.platform) ? "⇧" : "Shift", zoomKeys[index].key]) keys.append(element("kbd", "", {}, cap));
    item.append(keys);
    item.addEventListener("click", () => {
      close();
      zoomTo(!!index);
    });
    return item;
  });
  const separator = () => element("div", "frame-sep", { role: "separator" });
  menu.append(...items, custom, separator(), element("div", "frame-heading", { "aria-hidden": "true" }, "Zoom"), ...zooms);
  // The simulated viewport is a checkbox row at the end of the size menu, offered only when the host enables it.
  // Toggling it keeps the menu open, so the reviewer sees the switch happen.
  const simulate = element("button", "frame-sim", {
    type: "button",
    role: "menuitemcheckbox",
    "aria-labelledby": "frame-sim-label",
    "aria-describedby": "frame-sim-hint",
  });
  simulate.append(
    element("b", "", { id: "frame-sim-label" }, "Simulate real viewport"),
    // With frame.shell the app runs once, in the frame, so there is no second copy to warn about.
    element("span", "", { id: "frame-sim-hint" }, hooks.shell
      ? "Reloads this page inside a frame so breakpoints and popovers match this size."
      : "Reloads the page in a frame so breakpoints and popovers match this size. Runs a second copy of the app."),
  );
  if (viewport) menu.append(separator(), simulate);
  const edge = element("div", "frame-handle", {
    role: "slider",
    tabindex: "0",
    "aria-label": "Frame width",
    "aria-orientation": "horizontal",
    "aria-valuemin": String(LIMITS[0][0]),
    "aria-valuemax": String(LIMITS[0][1]),
  });
  const corner = element("div", "frame-corner", {
    role: "button",
    tabindex: "0",
    "aria-label": "Frame size: arrow keys change width and height",
  });
  const readout = element("div", "frame-readout", { hidden: "", role: "status" });
  // A scaled frame keeps rectangles and fixed pixel offsets apart, so some host popovers land off
  // target. Say so once, with 100% a click away.
  const hintKey = `${key}:scaled-tip`;
  const hint = element("div", "frame-hint", { role: "note", hidden: "" });
  const hintFull = element("button", "", { type: "button" }, "Use 100%");
  const hintClose = element("button", "frame-hint-close", { type: "button", "aria-label": "Dismiss tip" }, "×");
  hint.append(element("span", "", {}, "Some floating UI may be offset while scaled. Use 100% to check exact positions."), hintFull, hintClose);
  let hinted = false;
  try {
    hinted = localStorage.getItem(hintKey) === "1";
  } catch {
    /* Storage is blocked: show the tip this session. */
  }
  const dismissHint = () => {
    hinted = true;
    hint.hidden = true;
    try {
      localStorage.setItem(hintKey, "1");
    } catch {
      /* Keep it dismissed for this session. */
    }
  };
  layer.append(bar, menu, hint, edge, corner, readout);
  root.append(style, layer);

  let ratio = 1;
  const host = root.host as HTMLElement;
  // The simulated viewport's port scrolls natively; this pans the page itself.
  const panning = () => !!current?.pan && !layer.hidden && !state.active;
  // Space+drag pans either: the in-place frame, or the viewport iframe's port.
  const grabbable = () => !!current?.pan && !layer.hidden;
  const panTo = (x: number, y: number) => {
    const next = clampPan([x, y], range);
    if (next[0] === pan[0] && next[1] === pan[1]) return;
    pan = next;
    hooks.pan?.();
  };
  const panBy = (dx: number, dy: number) => panTo(pan[0] + dx / ratio, pan[1] + dy / ratio);
  // Thin panel-styled scrollbars; focused, they are the stage's keyboard handle.
  const bars = (["x", "y"] as const).map((axis) => {
    const track = element("div", "frame-scroll", {
      "data-axis": axis,
      role: "scrollbar",
      tabindex: "0",
      hidden: "",
      "aria-orientation": axis === "x" ? "horizontal" : "vertical",
      "aria-label": `Pan the frame ${axis === "x" ? "horizontally" : "vertically"}: arrow, Page and Home/End keys`,
      "aria-valuemin": "0",
    });
    const thumb = element("div", "frame-thumb");
    track.append(thumb);
    return { axis, track, thumb, length: 0, thumbLength: 0 };
  });
  // Space+drag pans from anywhere, the hand tool; nothing underneath is clicked.
  const hand = element("div", "frame-hand", { hidden: "", "aria-hidden": "true" });
  let grab: { x: number; y: number; pan: Size; id: number; port: HTMLElement | null } | null = null;
  let spaceHeld = false;
  layer.append(hand, ...bars.map((bar) => bar.track));
  let lastBox: Box | null = null;
  let lastZoom = 1;
  let hideTimer = 0;
  let pending: Size | null = null;
  let frame = 0;
  const logical = (): Size => [current?.width ?? 0, current?.height ?? 0];
  const resize = (next: Size, persist: boolean) => {
    clearTimeout(hideTimer);
    readout.textContent = dimensions(next);
    readout.hidden = false;
    pending = next;
    if (persist) {
      cancelAnimationFrame(frame);
      frame = 0;
      change(next, actualSize());
      hideTimer = window.setTimeout(() => (readout.hidden = true), 900);
    } else
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        if (pending) change(pending, actualSize(), false);
      });
  };
  // The tip steps aside while the size menu is open.
  let scaled = false;
  const showHint = () => (hint.hidden = hinted || !scaled || !menu.hidden);
  function close() {
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    showHint();
  }
  trigger.addEventListener("click", () => {
    const open = menu.hidden;
    menu.hidden = !open;
    showHint();
    trigger.setAttribute("aria-expanded", String(open));
    if (open) {
      fields.forEach((field, index) => (field.value = String(Math.round(logical()[index]))));
      (items.find((item) => item.getAttribute("aria-checked") === "true") ?? items[0]).focus();
    }
  });
  menu.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    close();
    trigger.focus();
  });
  const abort = new AbortController();
  document.addEventListener("pointerdown", (event) => {
    if (!menu.hidden && !event.composedPath().some((node) => node === menu || node === trigger)) close();
  }, { capture: true, signal: abort.signal });
  function zoomTo(full: boolean) {
    if (full) dismissHint();
    zoomChosen = true;
    change(size, full);
  }
  simulate.addEventListener("click", () => {
    chosen = true;
    change(size, actual, true, !separate, true);
    simulate.setAttribute("aria-checked", String(separate));
  });
  // The pointer is on the hint, not the page, so 100% opens at the page's top-left.
  hintFull.addEventListener("click", () => { fromStart = true; zoomTo(true); });
  // ⇧1 fits and ⇧0 shows 100% while Frame is on, also with focus in the simulated viewport,
  // except while typing or when one of Palette's own shortcuts uses the key.
  // Bubbling to the window, after Palette's own keys and never while shortcut help holds the keyboard.
  const taken = zoomKeys.map(({ key }) => Object.values(hooks.shortcuts ?? {}).some((shortcut) =>
    !!shortcut?.shift && !shortcut.alt && !shortcut.ctrl && !shortcut.meta && shortcut.key === key));
  const zoomKey = (event: KeyboardEvent) => {
    const index = ["Digit1", "Digit0"].indexOf(event.code);
    if (index < 0 || taken[index] || layer.hidden || !event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented || event.isComposing) return;
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    const entry = hooks.textEntry ?? typing;
    if (entry(event.composedPath()[0]) || (active?.localName !== "iframe" && entry(active ?? undefined))) return;
    event.preventDefault();
    zoomTo(!!index);
  };
  window.addEventListener("keydown", zoomKey, { signal: abort.signal });
  hooks.onFrame?.("keydown", zoomKey, { signal: abort.signal }, "window");
  hintClose.addEventListener("click", dismissHint);
  const typing = (node: EventTarget | undefined) =>
    !!(node as HTMLElement | undefined)?.isContentEditable || !!(node as Element | undefined)?.matches?.("input,textarea,select");
  // Over the stage margin the wheel pans; over the page, its own scrollers go first.
  window.addEventListener("wheel", (event) => {
    if (!panning() || event.ctrlKey || event.defaultPrevented) return;
    const path = event.composedPath();
    if (path.includes(host) && !bars.some((bar) => path.includes(bar.track)) && !path.includes(hand)) return;
    const [dx, dy] = wheelTravel(event, [lastBox?.width ?? innerWidth, lastBox?.height ?? innerHeight]);
    if (!path.includes(host) && scrollsFirst(path[0] as Node, dx, dy)) return;
    event.preventDefault();
    panBy(dx, dy);
  }, { capture: true, passive: false, signal: abort.signal });
  // The point under the pointer anchors Fit to 100%; Frame's own bar and menu don't count.
  document.addEventListener("pointermove", (event) => {
    if (!lastBox || event.pointerType === "touch" || event.composedPath().includes(layer)) return;
    const inside = event.clientX >= lastBox.left && event.clientX <= lastBox.left + lastBox.width &&
      event.clientY >= lastBox.top && event.clientY <= lastBox.top + lastBox.height;
    pointer = inside ? { x: event.clientX / lastZoom, y: event.clientY / lastZoom } : pointer;
  }, { capture: true, passive: true, signal: abort.signal });
  const release = () => {
    spaceHeld = false;
    if (!grab) hand.hidden = true;
  };
  // Space and its release fire in the viewport iframe's document once a click there focused it.
  const listen = (type: string, listener: (event: KeyboardEvent) => void) => {
    window.addEventListener(type, listener as EventListener, { capture: true, signal: abort.signal });
    hooks.onFrame?.(type, listener, { capture: true, signal: abort.signal }, "window");
  };
  listen("keydown", (event) => {
    if (event.key !== " " || event.ctrlKey || event.metaKey || event.altKey) return;
    if (!hand.hidden) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const path = event.composedPath();
    if (!grabbable() || event.repeat || path.includes(host) || typing(path[0])) return;
    event.preventDefault();
    event.stopPropagation();
    spaceHeld = true;
    hand.hidden = false;
  });
  listen("keyup", (event) => {
    if (event.key !== " " || hand.hidden) return;
    // A focused button would click on Space's release.
    event.preventDefault();
    event.stopPropagation();
    release();
  });
  // Focus leaving the page drops the hand: this window's blur, or the iframe's unless focus came back here.
  window.addEventListener("blur", release, { signal: abort.signal });
  hooks.onFrame?.("blur", () => setTimeout(() => document.hasFocus() || release()), { signal: abort.signal }, "window");
  hand.addEventListener("pointerdown", (event) => {
    if (event.button) return;
    event.preventDefault();
    hand.setPointerCapture(event.pointerId);
    hand.dataset.grabbing = "";
    const port = state.active ? surface() : null;
    grab = { x: event.clientX, y: event.clientY, pan: port ? [port.scrollLeft, port.scrollTop] : pan, id: event.pointerId, port };
  });
  hand.addEventListener("pointermove", (event) => {
    if (grab?.id !== event.pointerId) return;
    const [dx, dy] = [event.clientX - grab.x, event.clientY - grab.y];
    if (grab.port) grab.port.scrollTo(grab.pan[0] - dx, grab.pan[1] - dy);
    else panTo(grab.pan[0] - dx / ratio, grab.pan[1] - dy / ratio);
  });
  const drop = () => {
    grab = null;
    delete hand.dataset.grabbing;
    if (!spaceHeld) hand.hidden = true;
  };
  hand.addEventListener("pointerup", drop);
  hand.addEventListener("pointercancel", drop);
  for (const bar of bars) {
    const index = bar.axis === "x" ? 0 : 1;
    let drag: { start: number; pan: number; id: number } | null = null;
    bar.track.addEventListener("pointerdown", (event) => {
      if (event.button) return;
      event.preventDefault();
      bar.track.focus({ preventScroll: true });
      const at = index ? event.clientY : event.clientX;
      if (event.target !== bar.thumb) {
        // The track pages toward the pointer, like a native scrollbar.
        const thumb = bar.thumb.getBoundingClientRect();
        const page = (index ? lastBox?.height : lastBox?.width) ?? 0;
        const before = at < (index ? thumb.top : thumb.left);
        if (index) panBy(0, before ? -page * 0.9 : page * 0.9);
        else panBy(before ? -page * 0.9 : page * 0.9, 0);
        return;
      }
      bar.track.setPointerCapture(event.pointerId);
      bar.thumb.dataset.active = "";
      drag = { start: at, pan: pan[index], id: event.pointerId };
    });
    bar.track.addEventListener("pointermove", (event) => {
      if (drag?.id !== event.pointerId) return;
      const travel = ((index ? event.clientY : event.clientX) - drag.start) * range[index] / Math.max(1, bar.length - bar.thumbLength);
      if (index) panTo(pan[0], drag.pan + travel);
      else panTo(drag.pan + travel, pan[1]);
    });
    const stop = () => {
      drag = null;
      delete bar.thumb.dataset.active;
    };
    bar.track.addEventListener("pointerup", stop);
    bar.track.addEventListener("pointercancel", stop);
    bar.track.addEventListener("keydown", (event) => {
      const page = [lastBox?.width ?? 0, lastBox?.height ?? 0].map((value) => value * 0.9 / lastZoom);
      const step = ({
        ArrowLeft: [-40, 0], ArrowRight: [40, 0], ArrowUp: [0, -40], ArrowDown: [0, 40],
        PageUp: [0, -page[1]], PageDown: [0, page[1]],
      } as Record<string, number[]>)[event.key];
      if (event.key === "Home" || event.key === "End") {
        event.preventDefault();
        const end = event.key === "End" ? 1e9 : 0;
        if (event.shiftKey || index === 0) panTo(end, pan[1]);
        else panTo(pan[0], end);
        return;
      }
      if (!step) return;
      event.preventDefault();
      panTo(pan[0] + step[0], pan[1] + step[1]);
    });
  }
  // Keyboard focus moving to something beyond the stage brings it into view, as a scrolling page would.
  document.addEventListener("focusin", (event) => {
    const target = event.composedPath()[0] as Element;
    if (!panning() || !lastBox || !surface().contains(target) || !target.getBoundingClientRect) return;
    const rect = target.getBoundingClientRect();
    const reach = (start: number, size: number, low: number, length: number) =>
      start < low ? start - low - 24 : start + size > low + length ? Math.min(start - low - 24, start + size - low - length + 24) : 0;
    const dx = reach(rect.left, rect.width, lastBox.left, lastBox.width);
    const dy = reach(rect.top, rect.height, lastBox.top, lastBox.height);
    if (dx || dy) panBy(dx, dy);
  }, { capture: true, signal: abort.signal });
  // Clicking the stage margin focuses the stage, so the keys pan (on mousedown, so the
  // browser's own focus change on the margin doesn't undo it).
  document.addEventListener("mousedown", (event) => {
    const target = event.composedPath()[0];
    if (!panning() || (target !== document.documentElement && target !== document.body)) return;
    event.preventDefault();
    (bars[1].track.hidden ? bars[0] : bars[1]).track.focus({ preventScroll: true });
  }, { capture: true, signal: abort.signal });
  for (const [handle, both] of [[edge, false], [corner, true]] as const) {
    let start: { x: number; y: number; size: Size; ratio: number } | null = null;
    handle.addEventListener("pointerdown", (event) => {
      if (event.button) return;
      event.preventDefault();
      handle.setPointerCapture(event.pointerId);
      handle.dataset.active = "";
      start = { x: event.clientX, y: event.clientY, size: logical(), ratio };
    });
    handle.addEventListener("pointermove", (event) => {
      if (!start) return;
      resize([
        clamp(start.size[0] + (event.clientX - start.x) / start.ratio),
        both ? clamp(start.size[1] + (event.clientY - start.y) / start.ratio, 1) : Math.round(start.size[1]),
      ], false);
    });
    const end = () => {
      if (!start) return;
      start = null;
      delete handle.dataset.active;
      resize(pending ?? logical(), true);
    };
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
    handle.addEventListener("keydown", (event) => {
      const step = event.shiftKey ? 100 : 10;
      const delta = ({
        ArrowRight: [step, 0],
        ArrowLeft: [-step, 0],
        ...(both ? { ArrowDown: [0, step], ArrowUp: [0, -step] } : {}),
        // The width slider also answers Page and Home/End, to its declared bounds.
        ...(both ? {} : { PageUp: [100, 0], PageDown: [-100, 0], Home: [-Infinity, 0], End: [Infinity, 0] }),
      } as Record<string, Size>)[event.key];
      if (!delta) return;
      event.preventDefault();
      event.stopPropagation();
      const [width, height] = logical();
      resize([clamp(width + delta[0]), clamp(height + delta[1], 1)], true);
    });
  }
  return {
    view(box, window) {
      const view = frameView(
        box,
        size === "window" ? window : size === "available" ? [box.width, box.height] : size,
        actualSize(),
      );
      range = view.pan ? [Math.max(0, view.width * view.scale - box.width), Math.max(0, view.height * view.scale - box.height)] : [0, 0];
      pan = clampPan(pan, range);
      // The stage pan moves the page itself; the viewport iframe's port scrolls natively instead.
      const offset = state.active ? [0, 0] : pan;
      return (current = { ...view, left: view.left - offset[0], top: view.top - offset[1] });
    },
    sized: size !== "window" || actual,
    get separate() {
      return separate;
    },
    get fitsWindow() {
      return size === "window";
    },
    status(next) {
      state = next;
      if (current) this.update(lastBox, lastZoom);
    },
    update(box, zoom = 1) {
      lastBox = box;
      lastZoom = zoom;
      const view = (current ??=
        box &&
        frameView(
          { left: box.left / zoom, top: box.top / zoom, width: box.width / zoom, height: box.height / zoom },
          [innerWidth / zoom, innerHeight / zoom],
          false,
        ));
      layer.hidden = !box || !view;
      if (!box || !view) return close();
      ratio = view.scale * zoom;
      const frame = surface();
      const rect = frame.getBoundingClientRect();
      // A panned 100% frame is clipped to its box while the document scrolls it.
      if (!state.active) frame.style.clipPath = view.pan
        ? `inset(${[
            box.top - rect.top,
            rect.right - box.left - box.width,
            rect.bottom - box.top - box.height,
            box.left - rect.left,
          ].map((value) => `${Math.max(0, value) / zoom}px`).join(" ")} round ${12 / zoom}px)`
        : frame.style.clipPath;
      const preset = choices.findIndex(([, , choice]) =>
        typeof choice === "string" || typeof size === "string"
          ? choice === size
          : choice[0] === size[0] && choice[1] === size[1],
      );
      const name = preset < 0 ? "" : choices[preset][0];
      sizeName.textContent = name;
      sizeName.hidden = !name;
      sizeText.textContent = dimensions(logical());
      scale.textContent = `${Math.round(view.scale * 100)}%`;
      trigger.setAttribute("aria-label", `${name} ${sizeText.textContent} · ${scale.textContent}`.trim());
      readouts[0].textContent = dimensions([innerWidth / zoom, innerHeight / zoom]);
      readouts[1].textContent = dimensions([box.width / zoom, box.height / zoom]);
      items.forEach((item, index) => item.setAttribute("aria-checked", String(index === preset)));
      zooms.forEach((item, index) => item.setAttribute("aria-checked", String(!!index === actualSize())));
      simulate.setAttribute("aria-checked", String(separate));
      // The page itself because the simulated viewport can't load: the icon says why, in place of the breakpoint note.
      const failed = separate && !state.active && !state.loading && !!state.reason;
      tip.textContent = failed ? `${state.reason} Using current page.` : windowTip;
      info.setAttribute("aria-label", failed ? "Why the simulated viewport is unavailable" : "Viewport layout");
      info.setAttribute("aria-description", tip.textContent);
      note.toggleAttribute("data-reason", failed);
      loading.textContent = state.loading ? "Loading…" : "";
      info.hidden = !!state.loading;
      note.hidden = state.active || (!failed && !state.loading && Math.abs(view.width - innerWidth / zoom) < 1);
      edge.setAttribute("aria-valuenow", String(Math.round(view.width)));
      edge.setAttribute("aria-valuetext", `${dimensions(logical())} pixels`);
      // The bar sits in the gutter above the box; handles follow the visual frame.
      const top = Math.max(8, box.top - 40);
      place(bar, box.left, top);
      // The bar spans the box, so its container query can shorten the trigger before anything would clip.
      bar.style.width = `${box.width}px`;
      place(menu, box.left, top + 34);
      // The tip waits while the size menu is open, and goes once seen through.
      // The simulated viewport has no scaled-transform offsets to warn about.
      scaled = view.scale <= 0.999 && !state.active;
      showHint();
      // Bottom-left inside the stage, clear of the page's own header.
      hint.style.maxWidth = `${box.width - 24}px`;
      place(hint, box.left + 12, box.top + box.height - 12 - (hint.offsetHeight || 38));
      edge.hidden = corner.hidden = view.pan;
      place(edge, rect.right, rect.top, rect.height);
      place(corner, rect.right, rect.bottom);
      place(readout, Math.max(rect.left + 8, rect.right - 120), rect.bottom - 36);
      // The stage's scrollbars sit inside its edges; the hand covers it while Space is held.
      for (const bar of bars) {
        const index = bar.axis === "x" ? 0 : 1;
        const length = (index ? box.height : box.width) - 12;
        const span = range[index] * zoom;
        bar.track.hidden = !view.pan || span < 1 || state.active;
        if (bar.track.hidden) continue;
        bar.length = length;
        bar.thumbLength = Math.max(32, (length * length) / (length + span));
        const offset = ((length - bar.thumbLength) * pan[index]) / (range[index] || 1);
        Object.assign(bar.track.style, index
          ? { left: `${box.left + box.width - 12}px`, top: `${box.top}px`, width: "", height: `${length}px` }
          : { left: `${box.left}px`, top: `${box.top + box.height - 12}px`, width: `${length}px`, height: "" });
        Object.assign(bar.thumb.style, index
          ? { top: `${offset}px`, height: `${bar.thumbLength}px`, left: "", width: "" }
          : { left: `${offset}px`, width: `${bar.thumbLength}px`, top: "", height: "" });
        bar.track.setAttribute("aria-valuemax", String(Math.round(range[index])));
        bar.track.setAttribute("aria-valuenow", String(Math.round(pan[index])));
      }
      if (!view.pan) release();
      Object.assign(hand.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
    },
    destroy() {
      clearTimeout(hideTimer);
      cancelAnimationFrame(frame);
      abort.abort();
      style.remove();
      layer.remove();
    },
  };
}
