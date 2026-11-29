import type { PaletteTheme } from "./types.js";

/** Flip the host's `light` class as the page asks: "auto" reads the page's color-scheme, then the OS. */
export function followTheme(host: HTMLElement, theme: PaletteTheme = "auto", signal: AbortSignal): void {
  const query = theme === "auto" && typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: light)") : undefined;
  const apply = () => {
    const scheme = getComputedStyle(document.documentElement).colorScheme || "";
    const light = theme === "auto" ? (/light/.test(scheme) !== /dark/.test(scheme) ? /light/.test(scheme) : !!query?.matches) : theme === "light";
    host.classList.toggle("light", light);
  };
  apply();
  query?.addEventListener("change", apply, { signal });
}
