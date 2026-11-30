import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDesign } from "./design-e2e";

const chrome = [process.env.KOMO_E2E_CHROME, "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path): path is string => !!path && existsSync(path));
let directory: string, origin: string;
let server: Server, browser: Browser, playground = "";

beforeAll(async () => {
  if (!chrome) return;
  playground = (await readFile(resolve("playground/index.html"), "utf8")).replace("/fixture.js", "/entry.js");
  directory = await mkdtemp(join(tmpdir(), "komo-r20-"));
  await build({
    stdin: { contents: `
      import { initPalette } from ${JSON.stringify(resolve("src/index.ts"))};
      window.fetch=async()=>Response.json({threads:[],guests:true});
      window.palette=initPalette({endpoint:location.origin,project:'r20',repo:'example/review',branch:'fixture',restoreOpen:false,pollInterval:60000,design:{}});
    `, resolveDir: process.cwd(), loader: "ts" },
    outdir: directory, entryNames: "entry", bundle: true, splitting: true, format: "esm", platform: "browser", target: "es2022",
  });
  server = createServer(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    if (path === "/playground") { response.setHeader("content-type", "text/html"); response.end(playground); return; }
    try {
      const file = resolve(directory, `.${path}`);
      if (!file.startsWith(directory + "/")) throw new Error("outside fixture");
      response.setHeader("content-type", "text/javascript");
      response.end(await readFile(file));
    } catch { response.statusCode = 404; response.end(); }
  }).listen(0);
  origin = `http://localhost:${(server.address() as { port: number }).port}`;
  browser = await chromium.launch({ executablePath: chrome, args: ["--no-sandbox", "--disable-blink-features=EyeDropperAPI"] });
});

afterAll(async () => {
  await browser?.close();
  server?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
});

const frames = (page: Page) => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
const shadow = `[...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector")).shadowRoot`;

async function open(selector: string, phone: boolean) {
  const page = await browser.newPage(phone
    ? { viewport: { width: 390, height: 844 }, reducedMotion: "reduce", hasTouch: true, isMobile: true }
    : { viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(`${error.message}\n${error.stack}`));
  await page.goto(`${origin}/playground`);
  await page.waitForFunction(() => !!(window as any).palette);
  await openDesign(page);
  await page.evaluate(() => scrollTo(0, 0));
  if (phone) await page.locator(selector).tap(); else await page.locator(selector).click();
  await page.locator(".design-inspector .design-inspector__controls").waitFor({ state: "attached" });
  await frames(page);
  return { page, errors };
}

const focusNode = async (page: Page, css: string) => { await frames(page); await page.evaluate(`(() => { const n = [...${shadow}.querySelectorAll(${JSON.stringify(css)})].find(n => n.getClientRects().length); if (!n) throw new Error("none: ${css.replace(/"/g, "'")}"); n.focus(); })()`); };
const attr = (page: Page, css: string, name: string) => page.evaluate(`${shadow}.querySelector(${JSON.stringify(css)}).getAttribute(${JSON.stringify(name)})`) as Promise<string | null>;
const size = (page: Page, selector: string, property: "width" | "height") => page.evaluate(([s, p]) => parseFloat(getComputedStyle(document.querySelector(s)!)[p as "width"]), [selector, property]);

describe.skipIf(!chrome)("Design mode review fixes, round 20", () => {
  it("restarts a selection with Alt+ArrowDown from the toolbar button the second Escape lands on (the inspector title), but not inside a text field", async () => {
    const { page, errors } = await open("#hero-title", false);
    await focusNode(page, ".design-spacing__handle");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await frames(page);
    const on = () => page.evaluate(`!!${shadow}.querySelector(".design-geometry")?.hasAttribute("data-on")`);
    expect(await on()).toBe(false);
    expect(await page.evaluate(`${shadow}.activeElement?.className`)).toBe("design-inspector__target");
    await page.keyboard.press("Alt+ArrowDown");
    await frames(page);
    await expect.poll(on).toBe(true);
    // In a text field the arrows keep editing.
    await page.evaluate(`(() => { const r = ${shadow}; r.querySelector(".design-geometry__frame")?.focus(); })()`);
    await focusNode(page, '.design-inspector input[type="text"], .design-inspector input:not([type])');
    const before = await page.evaluate(`${shadow}.querySelector(".design-geometry__frame")?.getAttribute("aria-label")`);
    await page.keyboard.press("Alt+ArrowDown");
    await frames(page);
    expect(await page.evaluate(`${shadow}.querySelector(".design-geometry__frame")?.getAttribute("aria-label")`)).toBe(before);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps resize slider bounds fixed and true while Home and End are pressed", async () => {
    const { page, errors } = await open("#hero-title", false);
    const edge = '.design-geometry__handle[data-handle="s"]';
    await focusNode(page, edge);
    const read = async () => (await frames(page), { min: Number(await attr(page, edge, "aria-valuemin")), max: Number(await attr(page, edge, "aria-valuemax")), now: Number(await attr(page, edge, "aria-valuenow")), text: await attr(page, edge, "aria-valuetext"), real: Math.round(await size(page, "#hero-title", "height")) });
    const first = await read();
    await page.keyboard.press("Home");
    const home = await read();
    expect(home.min).toBe(first.min);
    expect(home.min).toBeGreaterThanOrEqual(16);
    expect(home.now).toBe(home.real);
    expect(home.real).toBe(home.min);
    expect(home.text).toBe(`Height ${home.real}px`);
    await page.keyboard.press("End");
    const end1 = await read();
    // The grown edge may sit off screen; focusing it again presses End a second time.
    await focusNode(page, edge).catch(() => undefined);
    await page.keyboard.press("End");
    const end2 = await read();
    for (const state of [home, end1, end2]) expect(state.max).toBe(first.max);
    for (const state of [end1, end2]) {
      expect(state.now).toBe(state.real);
      expect(state.text).toBe(`Height ${state.real}px`);
      expect(state.now).toBeLessThanOrEqual(state.max);
    }
    expect(errors).toEqual([]);
    await page.close();
  });

  it("never leaves a phone resize area under 44px, moving it clear of a pinned header or dropping it", async () => {
    const { page, errors } = await open("#hero-title", true);
    const small = () => page.evaluate(`[...${shadow}.querySelectorAll(".design-geometry__handle")].filter(n => n.getClientRects().length && !n.hidden).map(n => { const r = n.getBoundingClientRect(); return { name: n.dataset.handle, w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 }; }).filter(r => r.w < 43.9 || r.h < 43.9)`);
    expect(await small()).toEqual([]);
    // A header that cuts across the title's top.
    await page.evaluate(() => {
      const box = document.querySelector("#hero-title")!.getBoundingClientRect();
      const bar = document.createElement("div");
      Object.assign(bar.style, { position: "fixed", left: "0", right: "0", top: "0", height: `${box.top + 6}px`, background: "#ccc", zIndex: "50" });
      document.body.append(bar);
      dispatchEvent(new Event("resize"));
    });
    await frames(page);
    expect(await small()).toEqual([]);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps phone resize areas clear of comment pins", async () => {
    const { page, errors } = await open("#chart", true);
    const spots = await page.evaluate(`[...${shadow}.querySelectorAll(".design-geometry__handle")].filter(n => n.getClientRects().length && !n.hidden).map(n => { const r = n.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })`) as number[][];
    expect(spots.length).toBeGreaterThan(0);
    await page.evaluate(`(() => {
      const root = ${shadow};
      for (const [x, y] of ${JSON.stringify(spots)}) {
        const pin = document.createElement("button");
        pin.className = "pin test-pin";
        Object.assign(pin.style, { position: "fixed", translate: "none", transform: "none", margin: "0", left: (x - 17) + "px", top: (y - 17) + "px", width: "34px", height: "34px" });
        root.querySelector(".pins").append(pin);
      }
    })()`);
    await page.setViewportSize({ width: 391, height: 844 });
    await frames(page);
    const clash = await page.evaluate(`(() => {
      const root = ${shadow}, pins = [...root.querySelectorAll(".test-pin")].map(p => p.getBoundingClientRect());
      return [...root.querySelectorAll(".design-geometry__handle")].filter(n => n.getClientRects().length && !n.hidden).map(n => ({ name: n.dataset.handle, r: n.getBoundingClientRect() }))
        .filter(({ r }) => pins.some(pin => Math.min(r.right, pin.right) - Math.max(r.left, pin.left) > 0.5 && Math.min(r.bottom, pin.bottom) - Math.max(r.top, pin.top) > 0.5) || r.width < 43.9 || r.height < 43.9).map(h => h.name);
    })()`);
    expect(clash).toEqual([]);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("never puts the combined padding handle on a pin, resize area or other handle", async () => {
    const { page, errors } = await open("#chart", true);
    const bad = await page.evaluate(`(() => {
      const root = ${shadow}, all = root.querySelector(".design-spacing__handle[data-all]");
      if (!all || all.hidden || !all.getClientRects().length) return [];
      const r = all.getBoundingClientRect();
      return [...root.querySelectorAll(".design-geometry__handle, .design-spacing__handle, .pins > *")].filter(n => n !== all && n.getClientRects().length && !n.hidden)
        .filter(n => { const b = n.getBoundingClientRect(); return Math.min(r.right, b.right) - Math.max(r.left, b.left) > 0.5 && Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top) > 0.5; }).map(n => n.className);
    })()`);
    expect(bad).toEqual([]);
    expect(errors).toEqual([]);
    await page.close();
  });
});
