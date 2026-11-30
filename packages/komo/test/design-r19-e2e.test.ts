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
  directory = await mkdtemp(join(tmpdir(), "komo-r19-"));
  await build({
    stdin: { contents: `
      import { initPalette } from ${JSON.stringify(resolve("src/index.ts"))};
      window.fetch=async()=>Response.json({threads:[],guests:true});
      window.palette=initPalette({endpoint:location.origin,project:'r19',repo:'example/review',branch:'fixture',restoreOpen:false,pollInterval:60000,design:{}});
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

describe.skipIf(!chrome)("Design mode review fixes", () => {
  it("gives resize sliders a value, a range above it and spoken text, and announces resize undo and redo", async () => {
    const { page, errors } = await open("#hero-title", false);
    const edge = '.design-geometry__handle[data-handle="s"]';
    await focusNode(page, edge);
    const start = Number(await attr(page, edge, "aria-valuenow"));
    expect([await attr(page, edge, "aria-valuemin"), await attr(page, edge, "aria-valuenow"), await attr(page, edge, "aria-valuetext")]).toEqual(["16", String(start), `Height ${start}px`]);
    expect(Number(await attr(page, edge, "aria-valuemax"))).toBeGreaterThan(start);
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => page.locator('.sr-only[aria-live="polite"]').textContent()).toMatch(/^Undid height, \d+(\.\d+)?px$/);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect.poll(() => page.locator('.sr-only[aria-live="polite"]').textContent()).toMatch(/^Redid height, \d+(\.\d+)?px$/);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("clears the selection on a second Escape and lands on a named toolbar control, never the page body", async () => {
    for (const phone of [false, true]) {
      const { page, errors } = await open("#hero-title", phone);
      await focusNode(page, '.design-spacing__handle');
      await page.keyboard.press("Escape");
      expect(await page.evaluate(`${shadow}.activeElement?.className`)).toContain("design-geometry__frame");
      await page.keyboard.press("Escape");
      await frames(page);
      const where = await page.evaluate(`(() => { const r = ${shadow}, n = r.activeElement; return { body: document.activeElement === document.body, name: n ? (n.getAttribute("aria-label") || n.textContent || "").trim() : "", selected: !!r.querySelector(".design-geometry__frame:not([hidden])") && !!r.querySelector(".design-geometry")?.hasAttribute("data-on") }; })()`) as { body: boolean; name: string; selected: boolean };
      expect(where.body).toBe(false);
      expect(where.name).not.toBe("");
      expect(where.selected).toBe(false);
      expect(errors).toEqual([]);
      await page.close();
    }
  });

  it("starts a keyboard-only selection with Alt+ArrowDown when nothing is selected", async () => {
    const { page, errors } = await open("#hero-title", false);
    await focusNode(page, '.design-spacing__handle');
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.evaluate(`${shadow}.activeElement?.blur()`);
    await page.keyboard.press("Alt+ArrowDown");
    await frames(page);
    await expect.poll(() => page.evaluate(`!!${shadow}.querySelector(".design-geometry")?.hasAttribute("data-on")`)).toBe(true);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("ends phone edge hit areas where the 44px corner boxes begin", async () => {
    const { page, errors } = await open("#hero-title", true);
    const overlaps = await page.evaluate(`(() => {
      const hs = [...${shadow}.querySelectorAll(".design-geometry__handle")].filter(n => n.getClientRects().length && !n.hidden).map(n => ({ name: n.dataset.handle, r: n.getBoundingClientRect() }));
      const corners = hs.filter(h => h.name.length === 2), edges = hs.filter(h => h.name.length === 1);
      return edges.flatMap(e => corners.filter(c => Math.min(e.r.right, c.r.right) - Math.max(e.r.left, c.r.left) > 0.5 && Math.min(e.r.bottom, c.r.bottom) - Math.max(e.r.top, c.r.top) > 0.5).map(c => e.name + "/" + c.name));
    })()`);
    expect(overlaps).toEqual([]);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps resize handles out from under a fixed header, as spacing does", async () => {
    const { page, errors } = await open("#hero-title", false);
    await page.evaluate(() => {
      const box = document.querySelector("#hero-title")!.getBoundingClientRect();
      const bar = document.createElement("div");
      bar.id = "test-bar";
      Object.assign(bar.style, { position: "fixed", left: "0", right: "0", top: `${box.top - 30}px`, height: `${box.height / 2 + 30}px`, background: "#ccc", zIndex: "50" });
      document.body.append(bar);
      dispatchEvent(new Event("resize"));
    });
    await frames(page);
    const under = await page.evaluate(`(() => {
      const bar = document.querySelector("#test-bar").getBoundingClientRect();
      return [...${shadow}.querySelectorAll(".design-geometry__handle")].filter(n => n.getClientRects().length && !n.hidden).map(n => { const r = n.getBoundingClientRect(); return { name: n.dataset.handle, hidden: r.top < bar.bottom && r.bottom > bar.top && r.left < bar.right && r.right > bar.left }; }).filter(h => h.hidden).map(h => h.name);
    })()`);
    expect(under).toEqual([]);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("jumps with Home and End, steps by 10 with Page Up and Down, and keeps the maximum above the value", async () => {
    const { page, errors } = await open("#hero-title", false);
    const spacing = '.design-spacing__handle[aria-label="Top margin"]';
    const top = () => page.evaluate(() => parseFloat(getComputedStyle(document.querySelector("#hero-title")!).marginTop));
    await focusNode(page, spacing);
    const start = await top();
    await page.keyboard.press("PageUp");
    expect(await top()).toBe(start + 10);
    await page.keyboard.press("PageDown");
    await page.keyboard.press("PageDown");
    expect(await top()).toBe(Math.max(0, start - 10));
    await frames(page);
    const max = Number(await attr(page, spacing, "aria-valuemax"));
    expect(max).toBeGreaterThan(await top());
    await page.keyboard.press("End");
    expect(await top()).toBe(max);
    await frames(page);
    // The range is fixed while the handle has focus, so End twice stays at the same maximum.
    expect(Number(await attr(page, spacing, "aria-valuemax"))).toBe(max);
    await page.keyboard.press("Home");
    expect(await top()).toBe(0);
    // A right margin lowers as arrows go right; Home still reaches 0 and End goes up.
    const right = '.design-spacing__handle[aria-label="Right margin"]';
    await focusNode(page, right);
    await page.keyboard.press("End");
    await frames(page);
    expect(await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector("#hero-title")!).marginRight))).toBeGreaterThan(0);
    await page.keyboard.press("Home");
    expect(await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector("#hero-title")!).marginRight))).toBe(0);
    // Resize edges: bottom grows with End, the top edge Home shrinks height to 0 only down to its minimum.
    const edge = '.design-geometry__handle[data-handle="s"]';
    await focusNode(page, edge);
    const height = await size(page, "#hero-title", "height");
    await page.keyboard.press("PageUp");
    await frames(page);
    expect(await size(page, "#hero-title", "height")).toBeCloseTo(height + 10, 0);
    expect(Number(await attr(page, edge, "aria-valuemax"))).toBeGreaterThan(Number(await attr(page, edge, "aria-valuenow")));
    await page.keyboard.press("End");
    await frames(page);
    expect(await size(page, "#hero-title", "height")).toBeGreaterThan(height + 10);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps the phone Margins chip off page text, buttons, links and pins", async () => {
    const { page, errors } = await open("#kpi-customers", true);
    await page.waitForTimeout(300);
    const state = await page.evaluate(`(() => {
      const chip = ${shadow}.querySelector(".design-spacing__route");
      if (!chip || chip.hidden || !chip.getClientRects().length) return { shown: false, hits: [] };
      // In the sheet's header it covers no page content: the sheet already does.
      if (chip.closest(".design-inspector__heading")) return { shown: true, hits: [] };
      const c = chip.getBoundingClientRect();
      const hits = [...document.querySelectorAll("a[href],button,input,select")].filter(n => { const r = n.getBoundingClientRect(); return r.width && r.height && r.left < c.right && c.left < r.right && r.top < c.bottom && c.top < r.bottom; }).map(n => n.textContent.trim().slice(0, 20));
      const pins = [...${shadow}.querySelectorAll(".pins > .pin, .pins > .pin-stack")].filter(n => { const r = n.getBoundingClientRect(); return r.width && r.left < c.right && c.left < r.right && r.top < c.bottom && c.top < r.bottom; }).length;
      return { shown: true, hits: [...hits, ...(pins ? ["pin"] : [])] };
    })()`) as { shown: boolean; hits: string[] };
    expect(state.hits).toEqual([]);
    expect(errors).toEqual([]);
    await page.close();
  });
});
