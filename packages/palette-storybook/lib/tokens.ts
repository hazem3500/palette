// Palette's design tokens, read from the widget's real stylesheets at runtime so
// the Foundations pages can never drift from the shipped CSS. Nothing is retyped.
import { DEFAULT_ACCENT } from "../../komo/src/accent.ts";
import { PRESETS } from "../../komo/src/accent-picker.tsx";
import { designModeStyles } from "../../komo/src/design-mode-styles.ts";
import { designPanelStyles } from "../../komo/src/design-panel-styles.ts";
import { styles } from "../../komo/src/styles.ts";

export const sources = { "styles.ts": styles, "design-mode-styles.ts": designModeStyles, "design-panel-styles.ts": designPanelStyles };
export { DEFAULT_ACCENT, PRESETS };

type Declaration = { selector: string; property: string; value: string };

let cache: Declaration[] | undefined;
/** Every declaration in every widget stylesheet, nested @media rules included. */
export function declarations(): Declaration[] {
  if (cache) return cache;
  const out: Declaration[] = [];
  const walk = (rules: CSSRuleList, selector = "") => {
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule) {
        for (const property of rule.style) out.push({ selector: rule.selectorText, property, value: rule.style.getPropertyValue(property).trim() });
        if (rule.cssRules.length) walk(rule.cssRules, rule.selectorText);
      } else if ("cssRules" in rule) walk((rule as CSSGroupingRule).cssRules, selector);
    }
  };
  for (const css of Object.values(sources)) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    walk(sheet.cssRules);
  }
  return (cache = out);
}

/** The surface variables the widget themes with: dark by default, light on `:host(.light…)`. */
export function themeVariables() {
  const read = (match: (selector: string) => boolean) =>
    new Map(declarations().filter((d) => match(d.selector) && d.property.startsWith("--")).map((d) => [d.property, d.value]));
  const dark = read((s) => s === ":host");
  const light = read((s) => s.startsWith(":host(.light"));
  return [...dark.keys()].map((name) => ({ name, dark: dark.get(name)!, light: light.get(name) }));
}

/** How often each value of these properties appears, most used first. */
export function tally(properties: string[], split?: (value: string) => string[]) {
  const counts = new Map<string, number>();
  for (const d of declarations()) {
    if (!properties.includes(d.property)) continue;
    for (const value of split ? split(d.value) : [d.value]) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, count }));
}

/** Hex colours written straight into the CSS, most used first. */
export function literalColours(limit = 32) {
  const counts = new Map<string, number>();
  for (const d of declarations())
    for (const hex of d.value.match(/#[0-9a-f]{3,8}\b/gi) ?? []) counts.set(hex.toLowerCase(), (counts.get(hex.toLowerCase()) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([value, count]) => ({ value, count }));
}

const px = (value: string) => Number.parseFloat(value);
export const fontSizes = () => tally(["font-size"]).filter((t) => /^\d+(\.\d+)?px$/.test(t.value)).sort((a, b) => px(b.value) - px(a.value));
export const fontWeights = () => tally(["font-weight"]).filter((t) => /^\d+$/.test(t.value)).sort((a, b) => Number(a.value) - Number(b.value));
export const radii = () =>
  tally(["border-radius", "border-top-left-radius"])
    .filter((t) => /^[\d.]+(px|%)$/.test(t.value) || t.value === "999px")
    .sort((a, b) => (a.value.endsWith("%") ? 1e4 : px(a.value)) - (b.value.endsWith("%") ? 1e4 : px(b.value)));
/** Drop shadows (not inset-only hairlines). */
export const shadows = () => tally(["box-shadow"]).filter((t) => t.value !== "none" && !/^inset[^,]*$/.test(t.value) && !t.value.includes("var("));

const splitList = (value: string) => value.split(/,(?![^(]*\))/).map((part) => part.trim());
export const durations = () =>
  tally(["transition-duration", "animation-duration"], splitList)
    .filter((t) => /^\d+m?s$/.test(t.value))
    .map((t) => ({ ...t, ms: t.value.endsWith("ms") ? px(t.value) : px(t.value) * 1000 }))
    .sort((a, b) => a.ms - b.ms);
export const easings = () =>
  tally(["transition-timing-function", "animation-timing-function"], splitList).filter((t) => /^(cubic-bezier|ease|linear|steps)/.test(t.value));
