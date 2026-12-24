import type { StorybookConfig } from "@storybook/html-vite";
import { mergeConfig } from "vite";

const config: StorybookConfig = {
  framework: { name: "@storybook/html-vite", options: {} },
  stories: ["../stories/**/*.mdx", "../stories/**/*.stories.ts"],
  addons: ["@storybook/addon-docs"],
  core: { disableTelemetry: true },
  // The widget is imported from packages/komo/src, as the playground does.
  viteFinal: (base) =>
    mergeConfig(base, {
      oxc: { jsx: { runtime: "automatic" } },
      build: { chunkSizeWarningLimit: 2000 },
    }),
};

export default config;
