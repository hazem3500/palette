// Mounts the real widget (packages/komo/src) on the demo site for one story, and
// drives it into the state the story shows. Every widget story goes through here.
import { initPalette } from "../../komo/src/index.ts";
import type { CommentsController, CommentsOptions, Identity, PinSize, Thread } from "../../komo/src/types.ts";
import { resetServer, server, type Network } from "./fake-api.ts";
import { ENDPOINT, PROJECT, me } from "./fixtures.ts";
import { hostPage, type Language } from "./host-page.ts";

/** The controls every widget story shares. */
export type WidgetArgs = {
  /** The signed-in reviewer's accent colour. */
  accent: string;
  /** Palette's `theme` option: follow the page, or force one. */
  theme: "auto" | "light" | "dark";
  /** Palette's `pins.size` option. */
  pins: PinSize;
  /** Language of the demo site and its feedback. */
  language: Language;
};

export const ACCENTS = {
  Lavender: "#c8b5f4",
  Blue: "#85b5ff",
  Mint: "#84d9bb",
  Yellow: "#f4d779",
  Peach: "#f5af87",
  Pink: "#efa5c6",
} as const;

export const widgetArgs: WidgetArgs = { accent: ACCENTS.Lavender, theme: "auto", pins: "full", language: "en" };

export const widgetArgTypes = {
  accent: {
    control: "select",
    options: Object.values(ACCENTS),
    labels: Object.fromEntries(Object.entries(ACCENTS).map(([name, value]) => [value, name])),
    description: "The reviewer's accent: pins, focus rings and their avatar use it.",
  },
  theme: { control: "inline-radio", options: ["auto", "light", "dark"], description: "`theme` option. Auto follows the page (the Mode toolbar)." },
  pins: { control: "inline-radio", options: ["full", "compact", "dot", "auto"], description: "`pins.size` option: how much room each pin takes." },
  language: { control: "inline-radio", options: ["en", "ar"], labels: { en: "English", ar: "العربية (RTL)" }, description: "Language of the demo site and its comments." },
} as const;

export type Scene = {
  /** Feedback on the server when the widget loads. */
  threads?: (args: WidgetArgs) => Thread[];
  /** Signed in as Alex by default; null is signed out. */
  user?: Identity | null;
  network?: Network;
  /** Extra Palette options. */
  options?: Partial<CommentsOptions>;
  /** Drives the mounted widget into the state the story shows. */
  act?: (ui: Ui, args: WidgetArgs) => Promise<void>;
};

let current: CommentsController | null = null;

/** Called before every story: removes the last widget and its saved state. */
export function cleanupWidget() {
  current?.destroy();
  current = null;
  document.querySelectorAll("[data-branch-comments]").forEach((node) => node.remove());
  delete document.documentElement.dataset.storyReady;
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    /* Storage blocked: nothing saved either. */
  }
  resetServer();
}

/** Story render function for a widget scene. */
export function renderScene(scene: Scene) {
  return (args: WidgetArgs) => {
    const root = hostPage(args.language);
    void mount(root, scene, args);
    return root;
  };
}

async function mount(root: HTMLElement, scene: Scene, args: WidgetArgs) {
  while (!root.isConnected) await frame();
  const user = scene.user === undefined ? { ...me, accentColor: args.accent } : scene.user;
  resetServer({ threads: scene.threads?.(args) ?? [], user, network: scene.network ?? "online" });
  const key = `palette:${ENDPOINT}:${PROJECT}`;
  if (user) {
    localStorage.setItem(key, "storybook-session");
    localStorage.setItem(`${key}:user`, JSON.stringify({ token: "storybook-session", user }));
  }
  current = initPalette({
    endpoint: ENDPOINT,
    project: PROJECT,
    repo: "hazem3500/palette",
    restoreOpen: false,
    pollInterval: 600_000,
    pageRoot: root,
    // Stories live at /iframe.html; the feedback belongs to the demo site's home page.
    page: () => "/",
    pageLabel: () => "Northwind › Overview",
    theme: args.theme,
    pins: { size: args.pins },
    ...scene.options,
  });
  const ui = new Ui(current);
  try {
    await ui.find(".toolbar, .panel", { timeout: 4000 }).catch(() => undefined);
    if (scene.network !== "pending" && scene.network !== "offline") await settle();
    await scene.act?.(ui, args);
    await settle();
  } catch (error) {
    // The smoke check fails on this, so a story that can't reach its state is caught.
    console.error(error);
  } finally {
    document.documentElement.dataset.storyReady = "true";
  }
}

/** Tells the smoke check a story without a widget has finished drawing. */
export function ready() {
  requestAnimationFrame(() => (document.documentElement.dataset.storyReady = "true"));
}

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Waits until pending requests answer and the page paints twice. */
async function settle() {
  await sleep(server.latency * 3 + 60);
  await frame();
  await frame();
}

/** Finds and pokes things inside the widget's shadow root. */
export class Ui {
  constructor(readonly controller: CommentsController) {}
  get root(): ShadowRoot {
    const root = document.querySelector("[data-branch-comments]")?.shadowRoot;
    if (!root) throw new Error("Palette is not mounted");
    return root;
  }
  async find<T extends HTMLElement = HTMLElement>(selector: string, { timeout = 3000, text }: { timeout?: number; text?: string } = {}): Promise<T> {
    const end = performance.now() + timeout;
    for (;;) {
      const all = [...(document.querySelector("[data-branch-comments]")?.shadowRoot?.querySelectorAll<T>(selector) ?? [])];
      const match = all.find((node) => (!text || node.textContent?.includes(text)) && node.getClientRects().length > 0);
      if (match) return match;
      if (performance.now() > end) throw new Error(`Story setup: nothing matches ${selector}${text ? ` with “${text}”` : ""}`);
      await sleep(40);
    }
  }
  /** Clicks the control with this accessible name (aria-label or text). */
  async press(name: string | RegExp, options?: { timeout?: number }) {
    const node = await this.byName(name, options);
    node.click();
    await sleep(60);
    return node;
  }
  async byName(name: string | RegExp, { timeout = 3000 }: { timeout?: number } = {}) {
    const end = performance.now() + timeout;
    const is = (value: string | null | undefined) => value != null && (typeof name === "string" ? value === name : name.test(value));
    for (;;) {
      const nodes = [...this.root.querySelectorAll<HTMLElement>("button, [role=menuitem], [role=button], summary, a, [aria-label]")];
      const match = nodes.find(
        (node) => (is(node.getAttribute("aria-label")) || is(node.textContent?.trim())) && node.getClientRects().length > 0 && !node.closest("[inert], [aria-hidden=true]"),
      );
      if (match) return match;
      if (performance.now() > end) throw new Error(`Story setup: no control named “${name}”`);
      await sleep(40);
    }
  }
  /** Types into a field the way a person would, so the widget's input handlers run. */
  async type(field: HTMLTextAreaElement | HTMLInputElement, text: string) {
    field.focus();
    field.value = text;
    field.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, data: text, inputType: "insertText" }));
    await sleep(60);
  }
  /** A real-looking click on the demo site, the way a reviewer picks an element. */
  async tap(selector: string) {
    const target = document.querySelector<HTMLElement>(selector);
    if (!target) throw new Error(`Story setup: the demo site has no ${selector}`);
    scrollBy(0, target.getBoundingClientRect().top - innerHeight / 2);
    await sleep(60);
    const box = target.getBoundingClientRect();
    const at = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, bubbles: true, composed: true, cancelable: true, view: window };
    const hit = document.elementFromPoint(at.clientX, at.clientY) ?? target;
    const pointer = { ...at, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons: 1 };
    hit.dispatchEvent(new PointerEvent("pointermove", { ...pointer, buttons: 0 }));
    hit.dispatchEvent(new PointerEvent("pointerdown", pointer));
    hit.dispatchEvent(new MouseEvent("mousedown", { ...at, button: 0, buttons: 1 }));
    hit.dispatchEvent(new PointerEvent("pointerup", { ...pointer, buttons: 0 }));
    hit.dispatchEvent(new MouseEvent("mouseup", { ...at, button: 0 }));
    hit.dispatchEvent(new MouseEvent("click", { ...at, button: 0 }));
    await sleep(120);
  }
  /** Presses a review shortcut on the page, e.g. "c" or "?". */
  async key(key: string, init: KeyboardEventInit = {}) {
    const code = /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key === "?" ? "Slash" : key;
    for (const type of ["keydown", "keyup"])
      document.body.dispatchEvent(new KeyboardEvent(type, { key, code, bubbles: true, composed: true, shiftKey: key === "?", ...init }));
    await sleep(80);
  }
}
