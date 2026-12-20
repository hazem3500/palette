// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { createStyleEdits } from "../src/design-preview.js";
import { evalMath } from "../src/css-value-parts.js";
import { fields, renderPanel, syncFields, type Control, type PanelContext } from "../src/design-panel.js";
import { enhance } from "../src/field-controls.js";

afterEach(() => document.body.replaceChildren());

/** The panel wired to the real undo history, as design-mode.ts does it. */
function mount(style = "display:flex;padding:8px;border-radius:4px", text = "x") {
  const element = document.createElement("div");
  element.setAttribute("style", style);
  element.textContent = text;
  document.body.append(element);
  const history: unknown[] = [];
  const edits = createStyleEdits(history as never);
  const context = {
    element, collapsed: new Set(), editText: document.createElement("button"),
    begin: (control: Control, property: string) => edits.begin(control, { value: element.style.getPropertyValue(property), priority: "" }),
    apply: (_control: Control, property: string, value: string | null) => { if (value) element.style.setProperty(property, value); },
    commit: (control: Control, property: string, final = true) => edits.commit(control, element, property, final),
    cancel: (control: Control, property: string) => edits.cancel(control, element, property),
    rerender: () => {},
  } satisfies PanelContext;
  const container = document.createElement("div");
  document.body.append(container);
  renderPanel(container, context);
  enhance(container, element);
  const input = (property: string) => container.querySelector<HTMLInputElement>(`input[data-property="${property}"]`)!;
  return { element, history, container, input };
}
const type = (input: HTMLInputElement, value: string) => {
  input.dispatchEvent(new Event("focus"));
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
const key = (input: HTMLElement, name: string, init: KeyboardEventInit = {}) =>
  input.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init }));
const drag = (handle: Element, dx: number, init: PointerEventInit = {}) => {
  handle.dispatchEvent(new PointerEvent("pointerdown", { clientX: 100, bubbles: true, cancelable: true, ...init }));
  handle.dispatchEvent(new PointerEvent("pointermove", { clientX: 100 + dx, bubbles: true, ...init }));
  handle.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
};

it("evaluates simple typed math and leaves everything else alone", () => {
  expect(evalMath("12+4")).toBe("16");
  expect(evalMath("(8+4)*2")).toBe("24");
  expect(evalMath("100/3px")).toBe("33.33px");
  expect(evalMath("10px - 5")).toBe("5px");
  for (const value of ["12", "-5", "12px", "auto", "1px+2em", "1+", "calc(1+2)", "2e3+1"]) expect(evalMath(value)).toBeUndefined();
});

it("edits padding one side at a time after unlinking, linking again evens them out", () => {
  const { element, container, input, history } = mount("padding:8px 4px 8px 12px");
  const group = container.querySelector<HTMLElement>('[aria-label="Padding"]')!;
  expect(group.querySelector('[data-property="padding"]')).toBeNull();
  const sides = ["top", "right", "bottom", "left"].map((side) => input(`padding-${side}`));
  expect(sides.map((side) => side.value)).toEqual(["8", "4", "8", "12"]);
  type(input("padding-right"), "20");
  input("padding-right").dispatchEvent(new Event("change"));
  expect(element.style.paddingRight).toBe("20px");
  expect(element.style.paddingLeft).toBe("12px");
  expect(history).toHaveLength(1);
  const link = group.querySelector<HTMLButtonElement>(".design-box__link")!;
  expect(link.getAttribute("aria-pressed")).toBe("false");
  link.click();
  expect(link.getAttribute("aria-pressed")).toBe("true");
  expect(element.style.padding).toBe("8px");
  expect(group.querySelector('[data-property="padding-top"]')).toBeNull();
});

it("starts linked when all sides agree and unlinks into four fields", () => {
  const { container, input } = mount("padding:8px");
  const group = container.querySelector<HTMLElement>('[aria-label="Padding"]')!;
  expect(input("padding").value).toBe("8");
  group.querySelector<HTMLButtonElement>(".design-box__link")!.click();
  expect(group.querySelectorAll("input[data-property]")).toHaveLength(4);
  expect(input("padding-top").getAttribute("aria-label")).toBe("Padding top");
});

it("takes CSS shorthand in the linked padding field, splitting it into the sides and unlinking", () => {
  const { element, container, input } = mount("padding:8px");
  const group = container.querySelector<HTMLElement>('[aria-label="Padding"]')!;
  const linked = input("padding");
  linked.focus();
  type(linked, "10 24");
  key(linked, "Enter");
  linked.dispatchEvent(new Event("change"));
  linked.blur();
  expect(["top", "right", "bottom", "left"].map((side) => element.style.getPropertyValue(`padding-${side}`))).toEqual(["10px", "24px", "10px", "24px"]);
  syncFields(container, () => false);
  expect(group.querySelector(".design-box__link")!.getAttribute("aria-pressed")).toBe("false");
  expect(["top", "right", "bottom", "left"].map((side) => input(`padding-${side}`).value)).toEqual(["10", "24", "10", "24"]);
});

it("edits each corner of the radius", () => {
  const { element, container, input } = mount("border-top-left-radius:2px;border-top-right-radius:6px");
  const group = container.querySelector<HTMLElement>('[aria-label="Corner radius"]')!;
  expect(group.querySelectorAll("input[data-property]")).toHaveLength(4);
  type(input("border-bottom-left-radius"), "10");
  input("border-bottom-left-radius").dispatchEvent(new Event("change"));
  expect(element.style.borderBottomLeftRadius).toBe("10px");
  expect(element.style.borderTopRightRadius).toBe("6px");
});

it("sets flex direction, wrap, justify and align from radio groups, and gap goes row and column for a grid", () => {
  const { element, container } = mount("display:flex;gap:4px");
  const group = (name: string) => container.querySelector<HTMLElement>(`[role=radiogroup][aria-label="${name}"]`)!;
  expect([...group("Direction").querySelectorAll("[role=radio]")].map((radio) => radio.getAttribute("aria-label")))
    .toEqual(["Row", "Column", "Row reversed", "Column reversed"]);
  group("Direction").querySelector<HTMLButtonElement>('[value="column"]')!.click();
  group("Wrap").querySelector<HTMLButtonElement>('[value="wrap"]')!.click();
  group("Justify").querySelector<HTMLButtonElement>('[value="space-between"]')!.click();
  group("Align").querySelector<HTMLButtonElement>('[value="center"]')!.click();
  expect(element.style.flexDirection).toBe("column");
  expect(element.style.flexWrap).toBe("wrap");
  expect(element.style.justifyContent).toBe("space-between");
  expect(element.style.alignItems).toBe("center");
  expect(group("Align").querySelector('[value="center"]')!.getAttribute("aria-checked")).toBe("true");
  expect(container.querySelector('[data-property="gap"]')).not.toBeNull();
  const grid = mount("display:grid").container;
  expect(grid.querySelector('[data-property="row-gap"]')).not.toBeNull();
  expect(grid.querySelector('[data-property="column-gap"]')).not.toBeNull();
  expect(grid.querySelector('[data-property="flex-direction"]')).toBeNull();
});

it("leaves vertical touch scrolling alone and scrubs only on horizontal intent", () => {
  const { element, container, history } = mount("width:40px");
  const box = container.querySelector('[data-field-property="width"]')!;
  const label = box.querySelector("label")!;
  const touch = (type: string, clientX: number, clientY: number) =>
    label.dispatchEvent(new PointerEvent(type, { pointerType: "touch", isPrimary: true, clientX, clientY, bubbles: true }));
  touch("pointerdown", 10, 10);
  touch("pointermove", 16, 40);
  touch("pointercancel", 16, 40);
  expect(element.style.width).toBe("40px");
  expect(history).toHaveLength(0);
  touch("pointerdown", 10, 10);
  touch("pointermove", 30, 11);
  expect(box.hasAttribute("data-scrubbing")).toBe(true);
  touch("pointerup", 30, 11);
  expect(box.hasAttribute("data-scrubbing")).toBe(false);
  expect(element.style.width).toBe("60px");
  expect(history).toHaveLength(1);
});

it("scrubs by dragging the glyph in one undo step, Shift tenfold and Alt a tenth", () => {
  const { element, container, history } = mount("width:40px;padding:8px");
  const glyph = container.querySelector('[data-field-property="width"] .design-field__glyph')!;
  drag(glyph, 25);
  expect(element.style.width).toBe("65px");
  expect(history).toHaveLength(1);
  drag(glyph, 5, { shiftKey: true });
  expect(element.style.width).toBe("115px");
  drag(glyph, 5, { altKey: true });
  expect(element.style.width).toBe("115.5px");
  expect(history).toHaveLength(3);
});

it("writes a scrub to the page once per frame", async () => {
  const { element, container } = mount("width:40px");
  const glyph = container.querySelector('[data-field-property="width"] .design-field__glyph')!;
  const writes: string[] = [];
  new MutationObserver(() => writes.push(element.style.width)).observe(element, { attributeFilter: ["style"] });
  glyph.dispatchEvent(new PointerEvent("pointerdown", { clientX: 0, bubbles: true, cancelable: true }));
  for (let x = 1; x <= 20; x++) glyph.dispatchEvent(new PointerEvent("pointermove", { clientX: x, bubbles: true }));
  expect(element.style.width).toBe("40px");
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(element.style.width).toBe("60px");
  glyph.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
});

it("nudges with the arrows, Shift by ten and Alt by a tenth, and announces a spinbutton", () => {
  const { element, input } = mount("padding:8px");
  const field = input("padding");
  expect(field.getAttribute("role")).toBe("spinbutton");
  expect(field.getAttribute("aria-valuenow")).toBe("8");
  field.dispatchEvent(new Event("focus"));
  key(field, "ArrowUp");
  expect(element.style.padding).toBe("9px");
  key(field, "ArrowUp", { shiftKey: true });
  expect(element.style.padding).toBe("19px");
  key(field, "ArrowDown", { altKey: true });
  expect(element.style.padding).toBe("18.9px");
  expect(field.getAttribute("aria-valuenow")).toBe("18.9");
});

it("computes typed math on Enter and reverts a field with Escape", () => {
  const { element, input, history } = mount("padding:8px");
  const field = input("padding");
  type(field, "12+4");
  key(field, "Enter");
  expect(field.value).toBe("16");
  expect(element.style.padding).toBe("16px");
  field.dispatchEvent(new Event("change"));
  type(field, "40");
  expect(element.style.padding).toBe("40px");
  key(field, "Escape");
  expect(element.style.padding).toBe("16px");
  expect(field.value).toBe("16");
  expect(history).toHaveLength(1);
});

it("declares every control with a name", () => {
  const { container } = mount("display:flex;padding:8px");
  for (const control of container.querySelectorAll("input[data-property], select[data-property]"))
    expect(control.getAttribute("aria-label") || control.labels?.length).toBeTruthy();
  expect(fields.some((field) => field.property === "padding-top")).toBe(true);
});
