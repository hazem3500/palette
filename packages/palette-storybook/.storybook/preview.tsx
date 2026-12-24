import { DocsContainer, type DocsContainerProps } from "@storybook/addon-docs/blocks";
import type { Preview } from "@storybook/html";
import { type PropsWithChildren, useEffect, useLayoutEffect, useState } from "react";
import { GLOBALS_UPDATED, SET_GLOBALS } from "storybook/internal/core-events";
import { addons } from "storybook/preview-api";
import { themes } from "storybook/theming";
import { installFakeApi } from "../lib/fake-api.ts";
import { cleanupWidget } from "../lib/palette.ts";
import "../lib/docs.css";

// Never the native EyeDropper (AGENTS.md): on macOS it takes over the pointer.
// The accent picker's eyedropper button gets this stub instead.
class EyeDropperStub {
  open() {
    return Promise.resolve({ sRGBHex: "#85b5ff" });
  }
}
Object.defineProperty(globalThis, "EyeDropper", { value: EyeDropperStub, configurable: true, writable: true });

installFakeApi();

type ColorMode = "light" | "dark";
const osMode = (): ColorMode => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
const asMode = (value: unknown): ColorMode => (value === "dark" || value === "light" ? value : osMode());
/** `&globals=colorMode:dark` in the address, before the channel says so. */
const urlMode = () => /colorMode:(dark|light)/.exec(decodeURIComponent(location.search))?.[1];

function applyMode(mode: ColorMode) {
  const root = document.documentElement;
  root.dataset.theme = mode;
  root.style.colorScheme = mode;
}

// Reduced motion is read through matchMedia, so the toolbar can fake the OS setting.
const nativeMatchMedia = window.matchMedia.bind(window);
let reduceMotion = false;
window.matchMedia = (query: string) => {
  if (!/prefers-reduced-motion/.test(query)) return nativeMatchMedia(query);
  const real = nativeMatchMedia(query).matches;
  const matches = /reduce/.test(query) ? reduceMotion || real : !reduceMotion && real;
  const quiet = () => {};
  return { matches, media: query, onchange: null, addEventListener: quiet, removeEventListener: quiet, addListener: quiet, removeListener: quiet, dispatchEvent: () => false } as MediaQueryList;
};

/** Docs pages follow the same light/dark switch as the stories. */
function Docs({ children, context }: PropsWithChildren<DocsContainerProps>) {
  const [mode, setMode] = useState<ColorMode>(() => asMode(urlMode()));
  useEffect(() => {
    const channel = addons.getChannel();
    const on = ({ globals }: { globals?: Record<string, unknown> }) => {
      if (globals?.colorMode) setMode(asMode(globals.colorMode));
    };
    channel.on(GLOBALS_UPDATED, on);
    channel.on(SET_GLOBALS, on);
    return () => {
      channel.off(GLOBALS_UPDATED, on);
      channel.off(SET_GLOBALS, on);
    };
  }, []);
  useLayoutEffect(() => applyMode(mode), [mode]);
  const theme =
    mode === "dark"
      ? { ...themes.dark, appContentBg: "#141414", appPreviewBg: "#141414", textColor: "#ececec" }
      : themes.light;
  return (
    <DocsContainer context={context} theme={{ ...theme, fontBase: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif' }}>
      {children}
    </DocsContainer>
  );
}

const preview: Preview = {
  beforeEach() {
    cleanupWidget();
  },
  decorators: [
    (story, context) => {
      applyMode(asMode(context.globals.colorMode));
      reduceMotion = context.globals.reducedMotion === "reduce";
      return story();
    },
  ],
  parameters: {
    layout: "fullscreen",
    backgrounds: { disable: true },
    actions: { disable: true },
    controls: { sort: "requiredFirst", expanded: true },
    viewport: {
      options: {
        phone: { name: "Phone (390)", styles: { width: "390px", height: "844px" }, type: "mobile" },
        tablet: { name: "Tablet (820)", styles: { width: "820px", height: "1180px" }, type: "tablet" },
      },
    },
    docs: {
      container: Docs,
      // The widget owns its whole page, so each docs example gets a frame of its own.
      story: { inline: false, height: "560px" },
      canvas: { sourceState: "none" },
    },
    options: {
      storySort: {
        order: [
          "Introduction",
          "For agents",
          "Foundations",
          ["Colours", "Type", "Radius and shadows", "Motion"],
          "Widget",
          ["Toolbar", "Pins", "Thread", "Composer", "Drawer", "Design mode", "Account", "Shortcut help"],
          "States",
          "Flows",
        ],
      },
    },
  },
  globalTypes: {
    colorMode: {
      description: "Light or dark page",
      toolbar: {
        title: "Mode",
        icon: "mirror",
        items: [
          { value: "light", title: "Light", icon: "sun" },
          { value: "dark", title: "Dark", icon: "moon" },
        ],
        dynamicTitle: true,
      },
    },
    reducedMotion: {
      description: "Preview the reduced-motion fallback",
      toolbar: {
        title: "Motion",
        icon: "transfer",
        items: [
          { value: "no-preference", title: "Full motion" },
          { value: "reduce", title: "Reduced motion" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { colorMode: osMode(), reducedMotion: "no-preference" },
};

export default preview;
