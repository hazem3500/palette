import { addons } from "storybook/manager-api";
import { create } from "storybook/theming";

const brand = { brandTitle: "Palette", brandUrl: "https://github.com/hazem3500/palette", brandTarget: "_blank" };
const dark = matchMedia("(prefers-color-scheme: dark)").matches;

addons.setConfig({
  theme: create({
    base: dark ? "dark" : "light",
    ...brand,
    colorPrimary: "#c8b5f4",
    colorSecondary: dark ? "#c8b5f4" : "#6d4fc2",
    fontBase: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
  }),
  sidebar: { showRoots: true },
});
