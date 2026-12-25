import type { StorybookConfig } from "@storybook/html-vite";
import { mergeConfig } from "vite";

const config: StorybookConfig = {
  framework: { name: "@storybook/html-vite", options: {} },
  stories: ["../stories/**/*.mdx", "../stories/**/*.stories.ts"],
  addons: ["@storybook/addon-docs"],
  core: { disableTelemetry: true },
  // Pick the page's mode before first paint, so a docs page's embedded story frame is never a white box
  // while it loads: from the address, else from the docs page that embeds it, else the OS.
  previewHead: (head) => `${head}
<script>
  (() => {
    let mode = /colorMode:(dark|light)/.exec(decodeURIComponent(location.search))?.[1];
    try { mode ||= parent !== window ? parent.document.documentElement.dataset.theme : undefined; } catch {}
    mode ||= matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    document.documentElement.dataset.theme = mode;
    document.documentElement.style.colorScheme = mode;
  })();
</script>`,
  // No "Get started" checklist in the sidebar or menu: this Storybook documents Palette, not Storybook.
  features: { sidebarOnboardingChecklist: false, menuOnboardingChecklist: false },
  // The widget is imported from packages/komo/src, as the playground does.
  viteFinal: (base) =>
    mergeConfig(base, {
      oxc: { jsx: { runtime: "automatic" } },
      build: { chunkSizeWarningLimit: 2000 },
    }),
};

export default config;
