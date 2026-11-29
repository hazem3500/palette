// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { initComments } from "../src/index";
import type { CommentsController, CommentsOptions, PaletteTheme } from "../src/types";

let controller: CommentsController | undefined;
let light = false;
let listeners: Array<() => void> = [];
const base: CommentsOptions = { endpoint: "https://example.test", project: "fixture", repo: "fixture", branch: "main" };
beforeEach(() => {
  light = false;
  listeners = [];
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({
    get matches() { return light; },
    addEventListener: (_: string, fn: () => void) => listeners.push(fn),
    removeEventListener() {},
  }));
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
  Object.defineProperty(Element.prototype, "getAnimations", { configurable: true, value: () => [] });
  Object.defineProperty(document, "elementsFromPoint", { configurable: true, value: () => [] });
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});
afterEach(() => {
  controller?.destroy();
  controller = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  document.documentElement.style.colorScheme = "";
  sessionStorage.clear();
  localStorage.clear();
});

const mount = (theme?: PaletteTheme) => {
  controller = initComments({ ...base, theme });
  return document.querySelector("[data-branch-comments]")!;
};

it("forces light or dark", () => {
  expect(mount("light").classList.contains("light")).toBe(true);
  controller!.destroy();
  light = true;
  expect(mount("dark").classList.contains("light")).toBe(false);
});

it("auto follows the OS and flips live", () => {
  const host = mount();
  expect(host.classList.contains("light")).toBe(false);
  light = true;
  listeners.forEach((fn) => fn());
  expect(host.classList.contains("light")).toBe(true);
});

it("auto lets an explicit page color-scheme win", () => {
  light = true;
  document.documentElement.style.colorScheme = "dark";
  expect(mount("auto").classList.contains("light")).toBe(false);
});

it("auto follows a color-scheme set only on body", () => {
  light = true;
  document.body.style.colorScheme = "dark";
  expect(mount("auto").classList.contains("light")).toBe(false);
  controller?.destroy();
  light = false;
  document.body.style.colorScheme = "light";
  expect(mount("auto").classList.contains("light")).toBe(true);
  document.body.style.colorScheme = "";
});

it("auto reads a dark page background when no color-scheme is declared", () => {
  light = true;
  document.body.style.background = "rgb(20, 20, 24)";
  expect(mount("auto").classList.contains("light")).toBe(false);
  document.body.style.background = "";
});

it("auto reads a light page background over a dark OS", () => {
  document.body.style.background = "rgb(250, 250, 250)";
  expect(mount("auto").classList.contains("light")).toBe(true);
  document.body.style.background = "";
});

it("auto walks past a transparent body to the html background", () => {
  document.documentElement.style.background = "rgb(255, 255, 255)";
  expect(mount("auto").classList.contains("light")).toBe(true);
  document.documentElement.style.background = "";
});

it("auto follows the site's own theme toggle on html or body", async () => {
  const host = mount("auto");
  expect(host.classList.contains("light")).toBe(false);
  document.documentElement.style.colorScheme = "light";
  await new Promise((done) => setTimeout(done));
  expect(host.classList.contains("light")).toBe(true);
  document.documentElement.style.colorScheme = "dark";
  await new Promise((done) => setTimeout(done));
  expect(host.classList.contains("light")).toBe(false);
  controller!.destroy();
  controller = undefined;
  document.documentElement.style.colorScheme = "light";
  await new Promise((done) => setTimeout(done));
  expect(host.classList.contains("light")).toBe(false);
});
