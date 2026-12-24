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
  directory = await mkdtemp(join(tmpdir(), "komo-r21-"));
  await build({
    stdin: { contents: `
      import { initPalette } from ${JSON.stringify(resolve("src/index.ts"))};
      window.fetch=async()=>Response.json({threads:[],guests:true});
      window.palette=initPalette({endpoint:location.origin,project:'r21',repo:'example/review',branch:'fixture',restoreOpen:false,pollInterval:60000,design:{}});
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

async function open(selector: string, phone: boolean, setup?: () => void) {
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
  if (setup) { await page.evaluate(setup); await frames(page); }
  if (phone) await page.locator(selector).tap(); else await page.locator(selector).click();
  await page.locator(".design-inspector .design-inspector__controls").waitFor({ state: "attached" });
  await frames(page);
  return { page, errors };
}

const focusNode = async (page: Page, css: string) => { await frames(page); await page.evaluate(`(() => { const n = [...${shadow}.querySelectorAll(${JSON.stringify(css)})].find(n => n.getClientRects().length); if (!n) throw new Error("none: ${css.replace(/"/g, "'")}"); n.focus(); })()`); };
const attr = (page: Page, css: string, name: string) => page.evaluate(`${shadow}.querySelector(${JSON.stringify(css)}).getAttribute(${JSON.stringify(name)})`) as Promise<string | null>;
const size = (page: Page, selector: string, property: "width" | "height") => page.evaluate(([s, p]) => parseFloat(getComputedStyle(document.querySelector(s)!)[p as "width"]), [selector, property]);


/** A short, empty box on the page: too small for four padding handles on a phone. */
const addShort = () => {
  const box = document.createElement("div");
  box.id = "r21-short";
  Object.assign(box.style, { height: "56px", width: "150px", margin: "40px 20px", background: "#cde" });
  document.querySelector("main")!.prepend(box);
};

/** A comment pin laid over the middle of the box, as a reviewer's note would sit. */
const pinOver = (page: Page, selector: string) => page.evaluate(`(() => {
  const root = ${shadow}, box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
  const pin = document.createElement("button");
  pin.className = "pin test-pin";
  Object.assign(pin.style, { left: (box.left + box.width / 2 - 40) + "px", top: (box.top + box.height / 2 - 40) + "px", width: "80px", height: "80px" });
  root.querySelector(".pins").append(pin);
  dispatchEvent(new Event("resize"));
})()`);

describe.skipIf(!chrome)("Design mode review fixes, round 21", () => {
  it("keeps the combined padding handle's whole 44px target off every other control, or leaves it out", async () => {
    const { page, errors } = await open("#r21-short", true, addShort);
    await pinOver(page, "#r21-short");
    await frames(page);
    const hits = await page.evaluate(`(() => {
      const root = ${shadow}, rect = n => { const r = n.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; };
      const meets = (a, b) => a[0] < b[2] - 0.5 && b[0] < a[2] - 0.5 && a[1] < b[3] - 0.5 && b[1] < a[3] - 0.5;
      const all = [...root.querySelectorAll(".design-spacing__handle[data-all]")].filter(n => !n.hidden && n.getClientRects().length);
      const others = [...root.querySelectorAll(".design-spacing__handle:not([data-all]), .design-geometry__handle, .pins > .pin")].filter(n => !n.hidden && n.getClientRects().length);
      return all.map(n => ({ size: rect(n).map(Math.round), over: others.filter(o => meets(rect(n), rect(o))).map(o => o.getAttribute("aria-label") || o.dataset.handle || o.className) }));
    })()`) as Array<{ size: number[]; over: string[] }>;
    for (const hit of hits) expect(hit.over).toEqual([]);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("gives padding its own Padding chip that opens the padding side fields", async () => {
    const { page, errors } = await open("#r21-short", true, addShort);
    await pinOver(page, "#r21-short");
    const chip = page.locator('.design-spacing__route[data-kind="padding"]');
    await chip.waitFor({ state: "visible" });
    expect(await chip.textContent()).toBe("Padding");
    expect(await chip.getAttribute("aria-label")).toBe("Edit padding on each side");
    expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.waitForTimeout(450);
    await chip.tap();
    await frames(page);
    const state = await page.evaluate(`(() => { const root = ${shadow}, node = root.activeElement; return { field: node?.closest("[data-field-property]")?.getAttribute("data-field-property"), inspectorOpen: root.querySelector(".design-inspector").getAttribute("aria-hidden") === "false" }; })()`);
    expect(state).toEqual({ field: "padding-left", inspectorOpen: true });
    expect(errors).toEqual([]);
    await page.close();
  });

  it("holds one spacing range while a handle is focused: End never raises it and arrows stop at it", async () => {
    const { page, errors } = await open("#hero-title", false);
    const handle = '.design-spacing__handle[aria-label="Top margin"]';
    const margin = () => size(page, "#hero-title", "height").then(() => page.evaluate(() => parseFloat(getComputedStyle(document.querySelector("#hero-title")!).marginTop)));
    const range = async () => (await frames(page), { min: Number(await attr(page, handle, "aria-valuemin")), max: Number(await attr(page, handle, "aria-valuemax")), now: Number(await attr(page, handle, "aria-valuenow")) });
    await focusNode(page, handle);
    const first = await range();
    await page.keyboard.press("End");
    const end1 = await range();
    await page.keyboard.press("End");
    const end2 = await range();
    expect([end1.max, end2.max]).toEqual([first.max, first.max]);
    expect(end2.now).toBe(first.max);
    expect(await margin()).toBe(first.max);
    // Up raises a top margin; at the end of the range it stays.
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Shift+ArrowUp");
    await frames(page);
    expect(await margin()).toBe(first.max);
    expect((await range()).max).toBe(first.max);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("reports a negative margin inside the range and keeps resize arrows inside theirs", async () => {
    const { page, errors } = await open("#hero-title", false);
    await page.evaluate(() => { document.querySelector<HTMLElement>("#hero-title")!.style.marginTop = "-20px"; dispatchEvent(new Event("resize")); });
    await frames(page);
    const handle = '.design-spacing__handle[aria-label="Top margin"]';
    await focusNode(page, handle);
    await frames(page);
    expect(Number(await attr(page, handle, "aria-valuemin"))).toBeLessThanOrEqual(-20);
    await page.keyboard.press("ArrowDown");
    await frames(page);
    expect(await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector("#hero-title")!).marginTop))).toBe(-21);
    await page.keyboard.press("Escape");
    await page.evaluate(() => { document.querySelector<HTMLElement>("#hero-title")!.style.marginTop = ""; dispatchEvent(new Event("resize")); });
    const edge = '.design-geometry__handle[data-handle="s"]';
    await focusNode(page, edge);
    await page.keyboard.press("Home");
    await frames(page);
    const least = Number(await attr(page, edge, "aria-valuemin"));
    expect(Math.round(await size(page, "#hero-title", "height"))).toBe(least);
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Shift+ArrowUp");
    await frames(page);
    expect(Math.round(await size(page, "#hero-title", "height"))).toBe(least);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("never leaves a phone side resize area under 44px on a short box, dropping it instead", async () => {
    const { page, errors } = await open("#r21-short", true, addShort);
    const small = await page.evaluate(`[...${shadow}.querySelectorAll(".design-geometry__handle")].filter(n => n.getClientRects().length && !n.hidden).map(n => { const r = n.getBoundingClientRect(); return { name: n.dataset.handle, w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 }; }).filter(r => r.w < 43.9 || r.h < 43.9)`);
    expect(small).toEqual([]);
    expect(errors).toEqual([]);
    await page.close();
  });
});
