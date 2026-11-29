import type { PaletteTheme } from "./types.js";

/** The page's own background, walking from body to html to the first non-transparent colour; undefined when none is painted. */
function pageLuminance(): number | undefined {
  for (const node of [document.body, document.documentElement]) {
    if (!node) continue;
    const m = /rgba?\(([^)]+)\)/.exec(getComputedStyle(node).backgroundColor);
    const [r, g, b, a = 1] = m ? m[1].split(/[ ,/]+/).filter(Boolean).map(Number) : [];
    if (m && a > 0.5 && [r, g, b].every((n) => n >= 0)) return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  }
}

/** Flip the host's `light` class as the page asks: "auto" reads the page's color-scheme, then its painted background, then the OS. */
export function followTheme(host: HTMLElement, theme: PaletteTheme = "auto", signal: AbortSignal): void {
  const query = theme === "auto" && typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: light)") : undefined;
  const apply = () => {
    // An explicit body color-scheme wins over html's: a page toggle may set it on either.
    const read = (node: Element | null) => (node ? getComputedStyle(node).colorScheme || "" : "");
    const body = read(document.body);
    const scheme = /light|dark/.test(body) ? body : read(document.documentElement);
    const luminance = theme === "auto" ? pageLuminance() : undefined;
    const light =
      theme !== "auto"
        ? theme === "light"
        : /light/.test(scheme) !== /dark/.test(scheme)
          ? /light/.test(scheme)
          : luminance !== undefined
            ? luminance > 0.5
            : !!query?.matches;
    host.classList.toggle("light", light);
  };
  apply();
  query?.addEventListener("change", apply, { signal });
  // A site's own theme toggle flips a class, data-theme or color-scheme on html or body.
  if (theme === "auto" && typeof MutationObserver === "function") {
    const watch = new MutationObserver(apply);
    for (const node of [document.documentElement, document.body])
      if (node) watch.observe(node, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
    signal.addEventListener("abort", () => watch.disconnect());
  }
}
