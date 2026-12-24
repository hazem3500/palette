// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { initComments } from "../src/index";
import type { CommentsController } from "../src/types";

const endpoint = "https://example.test";
const options = { endpoint, project: "fixture", repo: "fixture", branch: "main" };
let controller: CommentsController | undefined;

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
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
  localStorage.clear();
});

const notices = () =>
  [...document.querySelectorAll("*")].flatMap((node) => [
    ...(node.shadowRoot?.querySelectorAll<HTMLElement>(".floating-notice") ?? []),
  ]);

it("says comments didn't load and loads them again from Try again", async () => {
  let down = true;
  const fetch = vi.fn((url: URL) => {
    if (down) return Promise.resolve(new Response("", { status: 502 }));
    if (url.pathname.endsWith("/config"))
      return Promise.resolve(Response.json({ github: false, guests: true, guestResolve: false }));
    return Promise.resolve(Response.json({ threads: [], next: null }));
  });
  vi.stubGlobal("fetch", fetch);
  controller = initComments(options);

  const notice = await vi.waitFor(() => {
    const [only] = notices();
    expect(only?.querySelector("span")?.textContent).toBe("Comments didn’t load.");
    return only!;
  });
  const retry = [...notice.querySelectorAll("button")].find((button) => button.textContent === "Try again");
  expect(retry).toBeDefined();

  down = false;
  const before = fetch.mock.calls.length;
  retry!.click();
  // The notice stays, showing the retry is under way, until the load settles.
  expect(notices()).toEqual([notice]);
  expect(retry!.textContent).toBe("Trying…");
  expect(retry!.disabled).toBe(true);
  expect(retry!.getAttribute("aria-busy")).toBe("true");
  await vi.waitFor(() => {
    expect(fetch.mock.calls.slice(before).some(([url]) => url.pathname.endsWith("/config"))).toBe(true);
    expect(fetch.mock.calls.slice(before).some(([url]) => url.pathname.endsWith("/threads"))).toBe(true);
  });
  await vi.waitFor(() => expect(notices()).toEqual([]), { timeout: 3000 });
});

it("offers Try again again when the retry fails too", async () => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("", { status: 502 }))));
  controller = initComments(options);
  const first = await vi.waitFor(() => {
    const [only] = notices();
    expect(only).toBeDefined();
    return only!;
  });
  const retry = [...first.querySelectorAll("button")].find((button) => button.textContent === "Try again")!;
  retry.click();
  expect(retry.getAttribute("aria-busy")).toBe("true");
  await vi.waitFor(() => {
    const [only] = notices();
    expect(only).toBeDefined();
    expect(only).not.toBe(first);
    expect(only!.querySelector("span")?.textContent).toBe("Comments didn’t load.");
    expect(only!.querySelector(".notice-action")?.textContent).toBe("Try again");
  }, { timeout: 3000 });
});
