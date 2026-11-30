import { previewStyle } from "./design-preview.js";
import { afterHandleRelease, handleHeld } from "./design-hold.js";
// In-row controls for the Design panel's fields, fetched with the panel like the select menu:
// keyword fields whose every option has a natural icon (text alignment, border style) become a
// segmented control, weight options show in their own weight, numeric fields carry their
// unit inside the field, and a single-value numeric field keeps its value beside a bound
// token's chip. The native control stays the value store, so the field's focus,
// input and change listeners, Escape, syncFields and token chips keep working unchanged.
// Comments stay out of the CSS string: they would ship.

const css = `.design-box__head{display:flex;align-items:center;justify-content:space-between;height:20px;color:#b5b1ab;font-size:10px}.design-box__link{display:grid;place-items:center;width:20px;height:20px;padding:0;border:0;border-radius:4px;background:none;color:#77736f;cursor:pointer}.design-box__link:hover{color:#f1efeb}.design-box__link[aria-pressed=true]{background:#ffffff1a;color:#f1efeb}.design-box__link:focus-visible{outline:1px solid #bda6ef}.design-box__link svg{width:12px;height:12px;fill:none;stroke:currentColor;stroke-width:1.2;stroke-linecap:round}.design-box__body{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:6px 8px}.design-box__body[data-linked=true]{grid-template-columns:minmax(0,1fr)}.design-segments{display:flex;flex:1;gap:2px;min-width:0;height:100%;box-sizing:border-box;padding:2px}.design-field:has(>.design-segments)>select{display:none}.design-field:has(>.design-token-binding)>.design-segments{margin-right:24px}.design-segments button{flex:1;display:grid;place-items:center;min-width:0;padding:0;border:0;border-radius:4px;background:none;color:#898680;font:inherit;font-size:10px;cursor:pointer}.design-segments button:hover{color:#f1efeb}.design-segments button[aria-checked=true]{background:#ffffff1a;color:#f1efeb}.design-segments button:focus-visible{outline:1px solid #bda6ef;outline-offset:-1px}.design-segments svg{width:12px;height:12px;fill:none;stroke:currentColor;stroke-width:1.2;stroke-linecap:round}.design-field__unit{flex:none;padding-right:8px;color:#77736f;font-size:10px;pointer-events:none}.design-field__unit:empty{display:none}.design-field.design-field:has(>.design-field__unit:not(:empty))>input[data-property]{padding-right:2px}.design-field:has(>.design-token-binding)>.design-field__unit{margin-right:20px}.design-field:is([data-token-mode=token],[data-token-mode=connected])>.design-field__unit{visibility:hidden}.design-field:has(>.design-token-binding>.design-token-off:not([hidden]))>.design-field__unit{margin-right:30px}.design-field.design-field[data-inline-token]:is([data-token-mode=token],[data-token-mode=connected])>:is([data-property],.design-field__unit){visibility:visible}.design-field.design-field[data-inline-token]:is([data-token-mode=token],[data-token-mode=connected])>.design-field__unit{display:block;margin-right:calc(var(--chip,50%) + 30px)}.design-field.design-field[data-inline-token]:is([data-token-mode=token],[data-token-mode=connected]) .design-token-chip{left:auto;width:max-content;max-width:50%;box-sizing:border-box;overflow:clip;overflow-clip-margin:content-box}.design-field.design-field[data-inline-token]:is([data-token-mode=token],[data-token-mode=connected]) .design-token-binding select{left:auto;width:var(--chip,50%)}.design-token-chip__verb{display:contents}.design-field[data-inline-token] .design-token-chip__verb{display:none}.design-field.design-field[data-inline-token]:is([data-token-mode=token],[data-token-mode=connected])>input[data-property]{padding-right:2px}.design-field[data-inline-token]>.palette-tokens:not([data-custom])>.palette-tokens__head,.design-field[data-inline-token] .palette-custom__body>.palette-typed:not(.palette-typed__advanced){display:none}@media (pointer:coarse){.design-box__head{height:44px}.design-box__link{box-sizing:border-box;width:44px;height:44px;margin-right:-12px;padding:12px}.design-box__link,.design-box__link[aria-pressed]{background-clip:content-box}.design-segments{padding:0}}`;

/** Every option of these fields has a natural icon; other keyword fields keep the listbox. */
const icons: Record<string, Record<string, string>> = {
  "text-align": {
    left: "M1.5 2.5h9M1.5 5h6M1.5 7.5h9M1.5 10h6",
    center: "M1.5 2.5h9M3 5h6M1.5 7.5h9M3 10h6",
    right: "M1.5 2.5h9M4.5 5h6M1.5 7.5h9M4.5 10h6",
    justify: "M1.5 2.5h9M1.5 5h9M1.5 7.5h9M1.5 10h9",
  },
  "flex-direction": {
    row: "M1.5 6h8M7 3.5 9.5 6 7 8.5", column: "M6 1.5v8M3.5 7 6 9.5 8.5 7",
    "row-reverse": "M10.5 6h-8M5 3.5 2.5 6 5 8.5", "column-reverse": "M6 10.5v-8M3.5 5 6 2.5 8.5 5",
  },
  "flex-wrap": { nowrap: "M1.5 6h9", wrap: "M1.5 3.5h9M1.5 8.5h9" },
  "justify-content": {
    "flex-start": "M1.5 1.5v9M4 3.5v5M6.5 3.5v5", center: "M6 1.5v9M3.5 3.5v5M8.5 3.5v5", "flex-end": "M10.5 1.5v9M8 3.5v5M5.5 3.5v5",
    "space-between": "M1.5 1.5v9M10.5 1.5v9M6 3.5v5", "space-around": "M3 3.5v5M6 3.5v5M9 3.5v5",
  },
  "align-items": {
    "flex-start": "M1.5 1.5h9M3.5 4v5M7 4v3", center: "M1.5 6h9M3.5 3v6M7 4v4", "flex-end": "M1.5 10.5h9M3.5 3v5M7 5v3",
    stretch: "M1.5 1.5h9M1.5 10.5h9M3.5 3.5v5M7 3.5v5", baseline: "M1.5 6.5h9M3.5 3v3.5M7 4.5v2",
  },
  "border-style": {
    none: "M3 3l6 6M9 3 3 9",
    solid: "M1.5 6h9",
    dashed: "M1.5 6h2M5 6h2M8.5 6h2",
    dotted: "M2 6h.01M4.67 6h.01M7.33 6h.01M10 6h.01",
  },
};
/** Numeric fields edited in the row while they hold one value (a computed shorthand without spaces). */
/** Computed keywords that mean one of a segment's values: `start` is left, `normal` stretches or starts. */
const aliases: Record<string, Record<string, string>> = {
  "text-align": { start: "left", end: "right" },
  "justify-content": { start: "flex-start", end: "flex-end", normal: "flex-start", left: "flex-start", right: "flex-end" },
  "align-items": { start: "flex-start", end: "flex-end", normal: "stretch" },
};
/** Spoken and hover names for the layout segments. */
const names: Record<string, string> = {
  "flex-start": "Start", "flex-end": "End", center: "Center", "space-between": "Space between", "space-around": "Space around",
  stretch: "Stretch", baseline: "Baseline", row: "Row", column: "Column", "row-reverse": "Row reversed", "column-reverse": "Column reversed", nowrap: "No wrap", wrap: "Wrap",
};
const layout = new Set(["flex-direction", "flex-wrap", "justify-content", "align-items"]);
const single = new Set(["font-size", "line-height", "letter-spacing", "gap", "row-gap", "column-gap", "border-width", "padding", "margin", "border-radius"]);
const styled = new WeakSet<Node>();
/** A bound chip is as wide as its token's name; the value and the chip's hit area make room for it. */
const chips = globalThis.ResizeObserver && new ResizeObserver((entries) => {
  for (const { target } of entries) target.closest<HTMLElement>(".design-field")?.style.setProperty("--chip", `${(target as HTMLElement).offsetWidth}px`);
});

/** Runs `paint` whenever the control's value is set from code, as show() and syncFields do. */
function follow(control: HTMLInputElement | HTMLSelectElement, paint: () => void) {
  const own = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), "value")!;
  Object.defineProperty(control, "value", { configurable: true, get: () => own.get!.call(control), set: (value: string) => { own.set!.call(control, value); paint(); } });
  control.addEventListener("input", paint);
  paint();
}

export function enhance(container: HTMLElement, element: Element): void {
  const root = container.getRootNode();
  if ((root instanceof ShadowRoot || root === document) && !styled.has(root)) {
    styled.add(root);
    const style = document.createElement("style");
    style.textContent = css;
    (root instanceof ShadowRoot ? root : document.head).append(style);
  }
  for (const box of container.querySelectorAll<HTMLElement>(".design-field[data-field-property]")) {
    if (box.hasAttribute("data-enhanced")) continue;
    box.dataset.enhanced = "";
    const property = box.dataset.fieldProperty!;
    const control = box.querySelector<HTMLInputElement | HTMLSelectElement>(":scope > [data-property]");
    if (!control) continue;
    if (control instanceof HTMLSelectElement && property === "font-weight")
      for (const option of control.options) option.style.fontWeight = option.value;
    if (control instanceof HTMLSelectElement && icons[property]) segments(box, control, element, icons[property], aliases[property]);
    const inline = single.has(property);
    // Numeric fields are spinbuttons: the value is announced as a number, with its unit as the text.
    const spin = control instanceof HTMLInputElement && !!box.querySelector(":scope > .design-field__glyph") ? () => {
      const text = control.value.trim();
      if (/^-?\d*\.?\d+[a-z%]*$/i.test(text)) control.setAttribute("aria-valuenow", String(parseFloat(text)));
      else control.removeAttribute("aria-valuenow");
      control.setAttribute("aria-valuetext", text || "none");
    } : undefined;
    if (spin && !inline && !/design-field--(length|size)/.test(box.className)) follow(control as HTMLInputElement, spin);
    if (!(control instanceof HTMLInputElement) || !(inline || /design-field--(length|size)/.test(box.className))) continue;
    const unit = document.createElement("span");
    unit.className = "design-field__unit";
    unit.setAttribute("aria-hidden", "true");
    control.after(unit);
    // One value sits beside a bound token's chip, and its popup is the token list alone: the row
    // already names the field and holds the value; Edit as CSS stays. Several values keep Custom.
    // An open popup keeps its layout while its rows preview other values; it settles on close.
    const settle = () => {
      // A held handle writes this field every frame; its computed value is read once, after the release.
      if (inline && handleHeld()) return afterHandleRelease(settle);
      if (inline && !box.querySelector(":scope > .palette-tokens"))
        box.toggleAttribute("data-inline-token", !/\s/.test(getComputedStyle(element).getPropertyValue(property).trim()));
    };
    // The token chip joins the row when the design system's controls load, before or after this.
    const chip = () => { const node = box.querySelector(".design-token-chip"); if (node) chips?.observe(node); };
    if (inline) new MutationObserver(() => { chip(); settle(); }).observe(box, { childList: true });
    chip();
    follow(control, () => {
      // Plain numbers are pixels, except a unitless line height; a value with its own unit or a keyword shows none.
      unit.textContent = property !== "line-height" && /^-?\d*\.?\d+$/.test(control.value.trim()) ? "px" : "";
      settle();
      spin?.();
    });
  }
}

/** A radio group of icons: hover previews, a click or an arrow key keeps one change, Escape drops a preview. */
function segments(box: HTMLElement, select: HTMLSelectElement, element: Element, paths: Record<string, string>, alias: Record<string, string> = {}) {
  const group = document.createElement("div");
  group.className = "design-segments";
  group.setAttribute("role", "radiogroup");
  group.setAttribute("aria-label", select.getAttribute("aria-label") ?? "");
  let undo: (() => void) | undefined;
  const drop = () => { const back = undo; undo = undefined; back?.(); };
  const buttons = [...select.options].filter(option => paths[option.value]).map(option => {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "radio");
    button.value = option.value;
    const name = layout.has(select.dataset.property!) ? names[option.value] ?? option.label : option.label;
    button.title = name;
    button.setAttribute("aria-label", name);
    button.innerHTML = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="${paths[option.value]}"/></svg>`;
    button.addEventListener("pointerenter", () => {
      drop();
      if (select.value !== option.value) undo = previewStyle(element, select.dataset.property!, option.value);
    });
    button.addEventListener("pointerleave", drop);
    button.addEventListener("click", () => pick(option.value));
    return button;
  });
  const pick = (value: string) => {
    drop();
    if (select.value === value) return;
    // The field's own listeners: focus begins the edit, input applies it, change keeps it.
    select.dispatchEvent(new Event("focus"));
    select.value = value;
    select.dispatchEvent(new Event("input", { bubbles: true }));
    select.dispatchEvent(new Event("change", { bubbles: true }));
  };
  group.addEventListener("keydown", event => {
    const step = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[event.key];
    if (event.key === "Escape" && undo) { drop(); event.stopPropagation(); return; }
    if (!step) return;
    event.preventDefault();
    const at = Math.max(0, buttons.findIndex(button => button.getAttribute("aria-checked") === "true"));
    const next = (at + step + buttons.length) % buttons.length;
    pick(buttons[next].value);
    buttons[next].focus();
  });
  group.append(...buttons);
  select.after(group);
  // Start and end read as left and right; another value outside the icons checks none.
  follow(select, () => {
    const value = alias[select.value] ?? select.value;
    const at = buttons.findIndex(button => button.value === value);
    buttons.forEach((button, index) => {
      button.setAttribute("aria-checked", String(index === at));
      button.tabIndex = index === Math.max(at, 0) ? 0 : -1;
    });
  });
}
