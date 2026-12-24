import { handleHeld } from "./design-hold.js";
import { registerCustomField, inputValue, syncFields as syncCustom } from "./custom-field.js";

const groups = new WeakMap<Element, () => void>();
/** As custom-field's syncFields, and a linked box whose edges stop agreeing (a one-side drag) shows each edge live. */
export function syncFields(container: ParentNode, dirty: (control: Element) => boolean, only?: ReadonlySet<string>) {
  // `only` (a drag in progress) refreshes just those properties' fields, and the boxes (padding, margin) they belong to.
  for (const body of container.querySelectorAll(".design-box__body")) if (!only || only.has(body.parentElement?.getAttribute("aria-label")?.toLowerCase() ?? "")) groups.get(body)?.();
  syncCustom(container, dirty, only);
}
import { fieldLabel } from "./field-label.js";
import type { DesignTarget } from "./design-target.js";
import { designPanelStyles } from "./design-panel-styles.js";
import { toHex } from "./design-preview.js";
import { evalMath } from "./css-value-parts.js";

/** The property controls load as their own chunk, so the Design mode entry stays small. */
export { designPanelStyles };
export { toHex };

export type Control = HTMLInputElement | HTMLSelectElement;

export type Field = {
  property: string;
  label: string;
  kind: "color" | "length" | "size" | "select" | "text";
  /** Short letter or icon path; numeric fields scrub when it is dragged. */
  glyph?: string;
  wide?: boolean;
  values?: string[];
  min?: number;
  max?: number;
  /** One arrow press or scrub step; 1, or 0.1 for unitless text values. */
  step?: number;
  placeholder?: string;
  /** Sits in a grouped row: the label is read by assistive tech only, the glyph names it on screen. */
  compact?: boolean;
};

const edges = ["top", "right", "bottom", "left"] as const;
const edgeGlyph = [
  "M1.5 1.5h9M4 5h4v4H4z", "M10.5 1.5v9M3 4h4v4H3z", "M1.5 10.5h9M4 3h4v4H4z", "M1.5 1.5v9M5 4h4v4H5z",
];
const cornerGlyph = [
  "M1.5 10.5V6A4.5 4.5 0 0 1 6 1.5h4.5", "M1.5 1.5H6a4.5 4.5 0 0 1 4.5 4.5v4.5",
  "M1.5 10.5H6A4.5 4.5 0 0 0 10.5 6V1.5", "M1.5 1.5V6a4.5 4.5 0 0 0 4.5 4.5h4.5",
];
const cornerNames = ["top-left", "top-right", "bottom-right", "bottom-left"];
const title = (text: string) => text[0].toUpperCase() + text.slice(1);
const sides = (base: "padding" | "margin"): Field[] => edges.map((edge, index) => ({
  property: `${base}-${edge}`, label: `${title(base)} ${edge}`, kind: "length", glyph: edgeGlyph[index],
  compact: true, min: base === "margin" ? -200 : 0, max: 200,
}));
const corners: Field[] = cornerNames.map((name, index) => ({
  property: `border-${name}-radius`, label: `Radius ${name.replace("-", " ")}`, kind: "length", glyph: cornerGlyph[index], compact: true, max: 96,
}));

export interface PanelContext {
  element: DesignTarget;
  changed?: ReadonlyMap<string, string>;
  collapsed: Set<string>;
  editText: HTMLButtonElement;
  begin(control: Control, property: string): void;
  apply(control: Control, property: string, value: string | null): void;
  commit(control: Control, property: string, final?: boolean): void;
  cancel?(control: Control, property: string): void;
  /** The review shortcuts: a focused select leaves them, B and ? to their shortcut instead of typing ahead. */
  reserved?(event: KeyboardEvent): boolean;
  rerender(): void;
}

export const fields: Field[] = [
  { property: "width", label: "Width", kind: "size", glyph: "W" },
  { property: "height", label: "Height", kind: "size", glyph: "H" },
  { property: "padding", label: "Padding", kind: "length", glyph: "M1.5 1.5h9v9h-9zM4.5 4.5h3v3h-3z", max: 200, compact: true },
  { property: "gap", label: "Gap", kind: "length", glyph: "M1.5 1.5h3v9h-3zM7.5 1.5h3v9h-3z", max: 200 },
  { property: "row-gap", label: "Row gap", kind: "length", glyph: "M1.5 1.5h9v3h-9zM1.5 7.5h9v3h-9z", max: 200 },
  { property: "column-gap", label: "Column gap", kind: "length", glyph: "M1.5 1.5h3v9h-3zM7.5 1.5h3v9h-3z", max: 200 },
  { property: "margin", label: "Margin", kind: "length", glyph: "M4 4h4v4H4zM1 3V1h2m6 0h2v2m0 6v2H9m-6 0H1V9", min: -200, max: 200, compact: true },
  { property: "border-radius", label: "Corner radius", kind: "length", glyph: "M1.5 10.5V6A4.5 4.5 0 0 1 6 1.5h4.5", max: 96, compact: true },
  ...sides("padding"), ...sides("margin"), ...corners,
  { property: "display", label: "Layout", wide: true, kind: "select", values: ["block", "flex", "grid", "inline-flex", "inline-grid"] },
  { property: "flex-direction", label: "Direction", kind: "select", values: ["row", "column", "row-reverse", "column-reverse"], wide: true },
  { property: "flex-wrap", label: "Wrap", kind: "select", values: ["nowrap", "wrap"], wide: true },
  { property: "justify-content", label: "Justify", kind: "select", values: ["flex-start", "center", "flex-end", "space-between", "space-around"], wide: true },
  { property: "align-items", label: "Align", kind: "select", values: ["flex-start", "center", "flex-end", "stretch", "baseline"], wide: true },
  { property: "font-family", label: "Font family", kind: "text", wide: true, placeholder: "system-ui, sans-serif" },
  { property: "font-size", label: "Font size", kind: "length", wide: true, glyph: "M2 3V1.5h8V3M6 1.5v9m-1.5 0h3", min: 1, max: 160 },
  { property: "line-height", label: "Line height", kind: "text", glyph: "M1 1.5h10M1 10.5h10M3.5 8.5 6 3l2.5 5.5", placeholder: "1.4 or 24px" },
  { property: "letter-spacing", label: "Letter spacing", kind: "text", glyph: "M1 2.5v7M11 2.5v7M3.5 9.5 6 2.5l2.5 7M4.4 7h3.2", placeholder: "0 or 0.02em" },
  { property: "font-weight", label: "Weight", kind: "select", values: ["300", "400", "500", "600", "700", "800"] },
  { property: "text-align", label: "Alignment", kind: "select", values: ["left", "center", "right", "justify"] },
  { property: "color", label: "Text color", kind: "color", wide: true },
  { property: "background-color", label: "Fill", kind: "color", wide: true },
  { property: "border-width", label: "Border width", kind: "length", glyph: "M1 2.5h10M1 6h10M1 9.5h10", max: 24 },
  { property: "border-style", label: "Border style", kind: "select", values: ["none", "solid", "dashed", "dotted"] },
  { property: "border-color", label: "Border color", wide: true, kind: "color" },
  { property: "fill", label: "Fill", kind: "color", wide: true },
  { property: "stroke", label: "Stroke", kind: "color", wide: true },
  { property: "opacity", label: "Layer opacity", wide: true, kind: "text", glyph: "M6 1.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9v9", min: 0, max: 1, step: 0.01, placeholder: "0–1" },
  { property: "box-shadow", label: "Shadow", kind: "text", wide: true },
  { property: "stroke-width", label: "Stroke width", kind: "length", min: 0, max: 24 },
];

/** Fetched with the panel, so its first render already has styled selects. */
const selectMenu = import("./select-menu.js").catch(() => null);
const live = import("./live-colors.js").catch(() => null);
const controls = import("./field-controls.js").catch(() => null);

const typography = ["font-family", "font-size", "line-height", "letter-spacing", "font-weight", "text-align", "color"];

/** Opaque colors read as short hex; fully transparent ones as `transparent`; partial alpha stays exact. */
function shortColor(value: string): string {
  const alpha = value.match(/^rgba\(.*,\s*([\d.]+)\)$/)?.[1];
  if (alpha === undefined) return /^rgb\(/.test(value) ? toHex(value) : value || "transparent";
  return Number(alpha) ? value : "transparent";
}

/** The element's computed value, or `resolved` when a token already names it. */
export function valueFor(field: Field, element: DesignTarget, resolved?: string): string {
  const value = (resolved || getComputedStyle(element).getPropertyValue(field.property)).trim();
  if (field.kind === "color") return shortColor(value);
  if (field.kind === "length" || field.kind === "size") {
    const match = value.match(/^(-?\d+(?:\.\d+)?)px$/);
    return match ? String(Math.round(Number(match[1]) * 10) / 10) : field.kind === "size" ? value || "auto" : "0";
  }
  return value;
}

/** A colour picker shows its fill; a clear one shows a checkerboard rather than black. */
const paint = (swatch: HTMLInputElement | null, value: string) => {
  if (!swatch) return;
  swatch.value = toHex(value);
  swatch.toggleAttribute("data-clear", /^transparent$|^#(...0|.{6}00)$|(^rgba?\((.+,){3}|\/)\s*0?\.?0*%?\s*\)$/i.test(value.trim()));
};

/** Shared by every section, including the shared theme tokens. */
export function fieldControl(field: Field, context: Pick<PanelContext, "element" | "begin" | "apply" | "commit" | "cancel">) {
  const { element } = context;
  const box = document.createElement("div");
  box.className = `design-field design-field--${field.kind}`;
  box.dataset.fieldProperty = field.property;
  box.toggleAttribute("data-wide", !!field.wide);
  const control = field.kind === "select" ? document.createElement("select") : document.createElement("input");
  if (control instanceof HTMLSelectElement) {
    for (const value of field.values ?? []) {
      const option = document.createElement("option");
      option.value = option.textContent = value;
      control.append(option);
    }
  } else {
    control.type = field.kind === "length" ? "number" : "text";
    control.autocomplete = "off";
    control.spellcheck = false;
    control.placeholder = field.placeholder ?? "";
    if (field.kind === "length") {
      control.min = String(field.min ?? 0);
      control.max = String(field.max ?? 1000);
      control.setAttribute("inputmode", "decimal");
    }
  }
  const label = fieldLabel(control, field, box);
  if (field.compact) label.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap";
  const numeric = field.kind === "length" || field.kind === "size" || (field.kind === "text" && !!field.glyph);
  // A numeric field is a spinbutton: arrows, scrub and typed math all move its value (aria-valuenow follows in field-controls).
  if (numeric && field.glyph) control.setAttribute("role", "spinbutton");
  box.append(label);
  control.dataset.property = field.property;
  control.setAttribute("aria-label", field.label);
  /** The element's value, as on first render, Escape and syncFields. */
  const show = () => {
    const value = valueFor(field, element);
    if (control instanceof HTMLSelectElement && ![...control.options].some((option) => option.value === value)) control.prepend(new Option(value, value));
    control.value = value;
    paint(box.querySelector<HTMLInputElement>('input[type="color"]'), value);
  };
  show();
  const begin = () => context.begin(control, field.property);
  const apply = () => own(() => {
    context.apply(control, field.property, inputValue(field, control));
    context.commit(control, field.property, false);
  });
  const commit = () => own(() => context.commit(control, field.property));
  /** Typed math, "12+4" or "100/3px": the result replaces the expression when the edit is kept. */
  const solve = () => {
    const result = numeric && control instanceof HTMLInputElement ? evalMath(control.value) : undefined;
    if (result !== undefined) {
      control.value = field.kind === "length" ? result.replace(/px$/, "") : result;
      apply();
    }
    // Text the page can't use goes back to the element's value once the edit is kept.
    if (control.getAttribute("aria-invalid") === "true" || (field.kind === "color" && control.value.trim() && globalThis.CSS?.supports?.("color", control.value) === false)) {
      show();
      control.setAttribute("aria-invalid", "false");
    }
  };
  control.addEventListener("focus", begin);
  control.addEventListener("input", apply);
  control.addEventListener("change", solve);
  control.addEventListener("blur", solve);
  control.addEventListener("change", commit);
  control.addEventListener("blur", commit);
  if (field.kind === "color") {
    const swatch = document.createElement("input");
    swatch.type = "color";
    swatch.setAttribute("aria-label", `${field.label} picker`);
    const sync = () => paint(swatch, control.value);
    sync();
    swatch.addEventListener("pointerdown", begin);
    swatch.addEventListener("focus", begin);
    swatch.addEventListener("input", () => {
      control.value = swatch.value;
      swatch.removeAttribute("data-clear");
      apply();
    });
    swatch.addEventListener("change", commit);
    control.addEventListener("input", sync);
    box.append(swatch);
  }
  if (field.glyph) {
    const unitless = (unit: string) => field.kind === "text" && !unit;
    const read = () => {
      const match = control.value.trim().match(/^(-?\d*\.?\d+)([a-z%]*)$/i);
      const unit = match ? match[2] : field.kind === "text" ? "px" : "";
      return { unit, start: match ? Number(match[1]) : parseFloat(getComputedStyle(element).getPropertyValue(field.property)) || 0 };
    };
    const write = (value: number, unit: string) => {
      let next = Math.round(value * 100) / 100;
      if (field.kind !== "text" || field.max) next = Math.min(field.max ?? 1e4, Math.max(field.min ?? 0, next));
      control.value = `${next}${unit}`;
      apply();
    };
    /** One arrow press moves a step; Shift ten times as far, Alt a tenth. */
    const nudge = (scale: number) => {
      const { unit, start } = read();
      write(start + scale * (field.step ?? (unitless(unit) ? 0.1 : 1)), unit);
    };
    const glyph = document.createElement("span");
    glyph.className = "design-field__glyph";
    glyph.setAttribute("aria-hidden", "true");
    glyph.title = `${field.label} · drag to adjust`;
    if (field.glyph.length > 1) glyph.innerHTML = `<svg viewBox="0 0 12 12"><path d="${field.glyph}"/></svg>`;
    else glyph.textContent = field.glyph;
    label.title = glyph.title;
    if (field.property === "opacity") {
      control.setAttribute("aria-valuemin", "0");
      control.setAttribute("aria-valuemax", "1");
    }
    for (const handle of [glyph, label]) handle.addEventListener("pointerdown", (event) => {
      if (event.button || (event.pointerType === "touch" && !event.isPrimary)) return;
      event.preventDefault();
      begin();
      handle.setPointerCapture?.(event.pointerId);
      const { unit, start } = read();
      const per = field.step ?? (unitless(unit) ? 0.1 : 1);
      // One value per pixel moved (Shift ten, Alt a tenth); the page is written once per frame, from the total so far.
      let x = event.clientX, total = 0, frame = 0, queued = false, moved = false;
      const flush = () => { queued = false; write(start + total * per, unit); };
      const move = (next: PointerEvent) => {
        if (next.pointerId !== event.pointerId) return;
        if (!moved && event.pointerType === "touch" && Math.abs(next.clientX - x) < Math.max(5, Math.abs(next.clientY - event.clientY))) return;
        const scale = next.altKey ? 0.1 : next.shiftKey ? 10 : 1;
        total += (next.clientX - x) * scale;
        x = next.clientX;
        if (!moved && total) { moved = true; box.dataset.scrubbing = ""; }
        if (!queued) { queued = true; frame = requestAnimationFrame(flush); }
      };
      const end = (up: PointerEvent) => {
        if (up.pointerId !== event.pointerId) return;
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", end);
        handle.removeEventListener("pointercancel", end);
        delete box.dataset.scrubbing;
        if (queued) cancelAnimationFrame(frame);
        if (moved) {
          flush();
          // The first change expands the footer and can cover the bottom row.
          box.scrollIntoView?.({ block: "nearest" });
        }
        // The whole drag is one undo step, kept here.
        commit();
        if (!moved && up.type === "pointerup" && handle === label) control.focus();
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", end);
      handle.addEventListener("pointercancel", end);
    });
    (control as HTMLElement).addEventListener("keydown", (event) => {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      nudge((event.key === "ArrowUp" ? 1 : -1) * (event.shiftKey ? 10 : event.altKey ? 0.1 : 1));
    });
    box.append(glyph);
  }
  // Enter keeps the edit. In the quick bar it also keeps the field, its value selected for the next one; in the
  // panel it lets go, so Escape and Enter go back to the canvas.
  // Letting go of a panel field lands on the selection frame, never on the page.
  // A popup's own Escape reaches an unfocused field; focus stays where the popup puts it.
  // The frame then stands in for the canvas, so the next Escape still leaves Design mode.
  const letGo = () => {
    const root = control.getRootNode() as Document | ShadowRoot;
    if (root.activeElement !== control || control.closest(".design-quickbar")) return;
    const frame = root.querySelector?.<HTMLElement>(".design-geometry__frame");
    if (!frame || !frame.getClientRects().length) return control.blur();
    frame.dataset.landed = "";
    frame.addEventListener("blur", () => delete frame.dataset.landed, { once: true });
    frame.focus({ preventScroll: true });
  };
  if (control instanceof HTMLInputElement)
    control.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      solve();
      if (!control.closest(".design-quickbar")) return letGo();
      commit();
      control.select();
    });
  box.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    // Escape cancels the edit, then lets go of the text field, so the next one leaves Design mode.
    const typed = event.target === control;
    if (!context.cancel) return typed && letGo();
    event.preventDefault();
    event.stopImmediatePropagation();
    context.cancel(control, field.property);
    show();
    if (typed) letGo();
    queueMicrotask(() => {
      if (box.dataset.tokenMode !== "custom") box.querySelector<HTMLElement>(".design-token-binding select")?.focus();
    });
  });
  box.append(control);
  const own = registerCustomField(control, field, context, show);
  return box;
}

function toolButton(label: string, content: string, action: (event: MouseEvent) => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.textContent = content;
  button.addEventListener("click", action);
  return button;
}

const linkGlyph = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M5 7a2 2 0 0 0 2.8 0l2-2a2 2 0 0 0-2.8-2.8l-.6.6M7 5a2 2 0 0 0-2.8 0l-2 2A2 2 0 0 0 5 9.8l.6-.6"/></svg>';

/**
 * One value for all four edges (or corners) that unlinks into one field each, as in Figma.
 * It starts linked when the four computed values agree. Linking again sets every edge to the first.
 */
function boxGroup(context: PanelContext, name: string, whole: Field, parts: Field[]) {
  const wrap = document.createElement("div");
  wrap.className = "design-box";
  wrap.setAttribute("role", "group");
  wrap.setAttribute("aria-label", name);
  const head = document.createElement("div");
  head.className = "design-box__head";
  const caption = document.createElement("span");
  caption.textContent = name;
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "design-box__link";
  const body = document.createElement("div");
  body.className = "design-box__body";
  // Mid-hold only the dragged edges change, written inline in px: those read from the style and the rest once per hold, so a frame adds no style pass.
  let still: Map<string, string> | undefined;
  const values = () => {
    if (!handleHeld()) { still = undefined; return parts.map((part) => valueFor(part, context.element)); }
    still ??= new Map();
    return parts.map((part) => {
      const inline = context.element.style.getPropertyValue(part.property).trim();
      if (/^-?[\d.]+px$/.test(inline)) return valueFor(part, context.element, inline);
      if (!still!.has(part.property)) still!.set(part.property, valueFor(part, context.element));
      return still!.get(part.property)!;
    });
  };
  let linked = new Set(values()).size === 1, split = false;
  // Linked edges that come apart elsewhere (a one-side drag) unlink on their own, and link again once they agree.
  groups.set(body, () => {
    if (body.contains((body.getRootNode() as Document | ShadowRoot).activeElement)) return;
    const apart = new Set(values()).size > 1;
    if (linked ? apart : split && !apart) { split = linked; linked = !linked; draw(); }
  });
  const draw = () => {
    toggle.setAttribute("aria-pressed", String(linked));
    toggle.setAttribute("aria-label", linked ? `Edit ${name.toLowerCase()} one by one` : `Link ${name.toLowerCase()}`);
    toggle.title = toggle.getAttribute("aria-label")!;
    body.dataset.linked = String(linked);
    body.replaceChildren(...(linked ? [whole] : parts).map((field) => fieldControl(field, context)));
    // The linked field takes CSS shorthand too: "10 24" sets top and bottom to 10, the sides to 24, and unlinks.
    if (linked) body.querySelector("input")!.type = "text";
    void controls.then((module) => module?.enhance(body, context.element));
  };
  toggle.innerHTML = linkGlyph;
  toggle.addEventListener("click", () => {
    linked = !linked;
    split = false;
    if (linked) {
      // Linking makes the edges agree, as one undoable change.
      const [first, ...rest] = values();
      if (rest.some((value) => value !== first)) {
        const input = document.createElement("input");
        context.begin(input, whole.property);
        context.apply(input, whole.property, `${first}px`);
        context.commit(input, whole.property);
      }
    }
    draw();
  });
  head.append(caption, toggle);
  draw();
  wrap.append(head, body);
  return wrap;
}

function section(context: PanelContext, name: string, properties: string[] | null, tools: HTMLElement[] = []) {
  const wrap = document.createElement("section");
  wrap.className = "design-section";
  const tray = document.createElement("div");
  tray.className = "design-section__tools";
  tray.append(...tools);
  if (!properties) {
    const title = document.createElement("span");
    title.className = "design-section__title";
    title.textContent = name;
    wrap.append(title, tray);
    return wrap;
  }
  const group = document.createElement("details");
  group.className = "design-group";
  group.open = !context.collapsed.has(name);
  const summary = document.createElement("summary");
  summary.textContent = name;
  const grid = document.createElement("div");
  grid.className = "design-grid";
  const find = (property: string) => fields.find((field) => field.property === property)!;
  for (const property of properties) {
    if (property === "@padding") { grid.append(boxGroup(context, "Padding", find("padding"), sides("padding"))); continue; }
    if (property === "@margin") { grid.append(boxGroup(context, "Margin", find("margin"), sides("margin"))); continue; }
    if (property === "@radius") { grid.append(boxGroup(context, "Corner radius", find("border-radius"), corners)); continue; }
    const field = find(property);
    grid.append(fieldControl(context.element.namespaceURI === "http://www.w3.org/2000/svg" && property === "color" ? { ...field, label: "Color" } : field, context));
  }
  group.append(summary, grid);
  group.addEventListener("toggle", () => {
    if (!group.isConnected) return;
    if (group.open) context.collapsed.delete(name);
    else context.collapsed.add(name);
  });
  wrap.append(tray, group);
  return wrap;
}

/** This render's color fields follow the element's settled value (see live-colors.ts). */
function liveColors(container: HTMLElement, element: DesignTarget) {
  const boxes = [...container.querySelectorAll<HTMLElement>(".design-field--color")];
  if (boxes.length) void live.then((module) => module?.liveColors(boxes, element, valueFor));
}

/** Render only the sections that apply to the element; empty Fill and Border offer a quiet add. */
export function renderPanel(container: HTMLElement, context: PanelContext) {
  const { element, changed } = context;
  // Selects open Palette's own listbox once that module (fetched with the panel) is in.
  void selectMenu.then((menu) => menu?.attach(container, context.element, context.reserved));
  // Icon segments, weight samples and unit suffixes join the fields once their chunk is in.
  void controls.then((module) => module?.enhance(container, context.element));
  const style = getComputedStyle(element);
  if (element.namespaceURI === "http://www.w3.org/2000/svg") {
    container.append(
      section(context, "Layout", element.localName === "svg" ? ["width", "height", "display"] : ["display"]),
      section(context, "Appearance", ["color", "fill", "stroke", "stroke-width"]),
    );
    return liveColors(container, element);
  }
  const touched = (properties: string[]) => properties.some((property) => changed?.has(property));
  // Direct text, or text styles the element sets inline for its children.
  const text = !!element.textContent?.trim() ||
    /(?:^|;)\s*(?:color|font|line-height|text-align)/.test(element.getAttribute("style") ?? "") || touched(typography);
  const flex = /flex|grid/.test(style.display) || touched(["gap"]);
  const fill = shortColor(style.backgroundColor) !== "transparent" || touched(["background-color"]);
  const border = ["top", "right", "bottom", "left"].some((side) =>
    parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0 && style.getPropertyValue(`border-${side}-style`) !== "none",
  ) || touched(["border", "border-width", "border-style", "border-color"]);
  const shadow = (style.boxShadow && style.boxShadow !== "none") || touched(["box-shadow"]);
  const add = (name: string, property: string, value: string, focus: string) => toolButton(`Add ${name}`, "+", () => {
    const key = document.createElement("input");
    context.begin(key, property);
    context.apply(key, property, value);
    context.commit(key, property);
    context.rerender();
    container.querySelector<HTMLElement>(`[data-property="${focus}"]`)?.focus();
  });
  const grid = /grid/.test(style.display);
  container.append(section(context, "Layout", [
    "width", "height", "display",
    ...(/flex/.test(style.display) ? ["flex-direction", "flex-wrap"] : []),
    ...(/flex|grid/.test(style.display) ? ["justify-content", "align-items"] : []),
    ...(grid ? ["row-gap", "column-gap"] : flex ? ["gap"] : []),
    "@padding", "@margin", ...(border ? [] : ["@radius"]),
  ]));
  if (text) container.append(section(context, "Typography", typography, [context.editText]));
  container.append(
    fill ? section(context, "Fill", ["background-color"]) : section(context, "Fill", null, [add("fill", "background-color", "#ffffff", "background-color")]),
    border
      ? section(context, "Border", ["border-width", "@radius", "border-style", "border-color"])
      : section(context, "Border", null, [add("border", "border", "1px solid", "border-width")]),
    section(context, "Effects", shadow ? ["opacity", "box-shadow"] : ["opacity"], shadow ? [] : [add("shadow", "box-shadow", "0 1px 3px rgba(0, 0, 0, 0.12)", "box-shadow")]),
  );
  liveColors(container, element);
}
