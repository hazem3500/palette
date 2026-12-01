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
  directory = await mkdtemp(join(tmpdir(), "komo-r23-"));
  await build({
    stdin: { contents: `
      import { initPalette } from ${JSON.stringify(resolve("src/index.ts"))};
      window.fetch=async()=>Response.json({threads:[],guests:true});
      window.palette=initPalette({endpoint:location.origin,project:'r23',repo:'example/review',branch:'fixture',restoreOpen:false,pollInterval:60000,design:{}});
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


type Box = { left: number; top: number; right: number; bottom: number };
const meets = (a: Box, b: Box) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
/** The boxes of the text under `selector`, or of all page text when it is empty. */
const textOf = (page: Page, selector: string) => page.evaluate((selector) => {
  const scope = selector ? document.querySelector(selector)! : document.body, walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT), range = document.createRange(), boxes: Box[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue?.trim() || node.parentElement!.closest("script,style")) continue;
    range.selectNodeContents(node);
    for (const box of range.getClientRects()) if (box.width && box.height) boxes.push(box.toJSON());
  }
  return boxes;
}, selector);
const inRoot = <T,>(page: Page, run: string) => page.evaluate(`(() => { const root = ${shadow}; return (${run})(root); })()`) as Promise<T>;

describe.skipIf(!chrome)("Design mode visual fixes", () => {
  it("places the quick bar clear of the page text, near the selection, inside the viewport", async () => {
    const { page, errors } = await open("#hero-title", false);
    await frames(page);
    const quick = await inRoot<Box>(page, `root => root.querySelector(".design-quickbar").getBoundingClientRect().toJSON()`);
    const title = await page.locator("#hero-title").boundingBox();
    const subtitle = await textOf(page, ".hero p");
    expect(subtitle.length).toBeGreaterThan(0);
    for (const line of subtitle) expect(meets(quick, line)).toBe(false);
    for (const line of await textOf(page, "")) expect(meets(quick, line), JSON.stringify(line)).toBe(false);
    expect(quick.left).toBeGreaterThanOrEqual(0);
    expect(quick.top).toBeGreaterThanOrEqual(0);
    expect(quick.bottom).toBeLessThanOrEqual(800);
    expect(Math.abs(quick.top - title!.y) < 300 || Math.abs(quick.left - title!.x) < 800).toBe(true);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("moves a comment pin off the selection's handles and padding band, and puts it back on deselect", async () => {
    const { page, errors } = await open("#kpi-revenue", false);
    const plant = () => inRoot<void>(page, `root => {
      const band = root.querySelector(".design-spacing__band[data-kind=padding][data-side=left]").getBoundingClientRect();
      let pin = root.querySelector(".test-pin");
      if (!pin) { pin = document.createElement("button"); pin.className = "pin test-pin"; root.querySelector(".pins").append(pin); }
      Object.assign(pin.style, { left: "0px", top: "0px", width: "24px", height: "24px" });
      const at = pin.getBoundingClientRect();
      pin.style.left = band.left + band.width / 2 - 12 - at.left + "px";
      pin.style.top = band.top + band.height * 0.2 - 12 - at.top + "px";
    }`);
    await plant();
    const overlaps = () => inRoot<boolean>(page, `root => {
      const pin = root.querySelector(".test-pin").getBoundingClientRect();
      return [...root.querySelectorAll(".design-spacing__handle, .design-geometry__handle, .design-spacing__band[data-kind=padding]")].filter(node => node.getClientRects().length).some(node => { const box = node.getBoundingClientRect(); return pin.left < box.right && pin.right > box.left && pin.top < box.bottom && pin.bottom > box.top; });
    }`);
    await expect.poll(async () => { await frames(page); return overlaps(); }).toBe(false);
    const point = await page.evaluate(() => {
      for (let y = innerHeight - 4; y > 0; y -= 24) for (let x = 4; x < innerWidth; x += 24) {
        const node = document.elementFromPoint(x, y);
        if (node === document.body || node === document.documentElement || node === document.querySelector("main")) return [x, y];
      }
      return null;
    });
    await page.mouse.click(point![0], point![1]);
    await page.locator(".design-inspector__empty").waitFor();
    await expect.poll(() => inRoot<boolean>(page, `root => !root.querySelector(".test-pin").style.getPropertyValue("--nudge") && !root.querySelector(".test-pin").style.getPropertyValue("--nudge-y")`)).toBe(true);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps the phone padding handle off the element's text", async () => {
    const { page, errors } = await open("#kpi-revenue", true);
    await page.waitForTimeout(300);
    const own = await textOf(page, "#kpi-revenue");
    const handles = await inRoot<Box[]>(page, `root => [...root.querySelectorAll(".design-spacing__handle[data-kind=padding]")].filter(node => !node.hidden).map(node => { const b = node.getBoundingClientRect(); const x = (b.left + b.right) / 2, y = (b.top + b.bottom) / 2; return { left: x - 11, right: x + 11, top: y - 11, bottom: y + 11, hitW: b.width, hitH: b.height }; })`);
    expect(handles.length).toBeGreaterThan(0);
    for (const handle of handles as (Box & { hitW: number; hitH: number })[]) {
      expect(Math.min(handle.hitW, handle.hitH)).toBeGreaterThanOrEqual(44);
      for (const line of own) expect(meets(handle, line)).toBe(false);
    }
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps the pin's touch target outside a phone selection and leaves the resize corner reachable", async () => {
    const { page, errors } = await open("#hero-title", true);
    try {
      await inRoot<void>(page, `root => {
        const box = root.querySelector(".design-geometry__frame").getBoundingClientRect();
        const pin = document.createElement("button");
        pin.className = "pin test-pin";
        pin.addEventListener("click", () => { pin.dataset.tapped = ""; });
        Object.assign(pin.style, { left: "0px", top: "0px", width: "34px", height: "34px" });
        root.querySelector(".pins").append(pin);
        const at = pin.getBoundingClientRect();
        pin.style.left = box.right - 38 - at.left + "px";
        pin.style.top = box.top + 10 - at.top + "px";
      }`);
      await expect.poll(() => inRoot<boolean>(page, `root => {
        const pin = root.querySelector(".test-pin"), r = pin.getBoundingClientRect();
        const box = root.querySelector(".design-geometry__frame").getBoundingClientRect();
        const handle = root.querySelector(".design-geometry__handle[data-handle=ne]");
        const h = handle.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        const corners = [[x - 21, y - 21], [x + 21, y - 21], [x - 21, y + 21], [x + 21, y + 21]];
        return r.width === 34 && r.height === 34
          && (y + 22 <= box.top || y - 22 >= box.bottom || x + 22 <= box.left || x - 22 >= box.right)
          && corners.every(([x, y]) => root.elementFromPoint(x, y) === pin)
          && !handle.hidden && h.width >= 44 && h.height >= 44
          && root.elementFromPoint(Math.min(innerWidth - 1, h.left + h.width / 2), h.top + h.height / 2) === handle;
      }`)).toBe(true);
      const mark = (await page.locator(".test-pin").boundingBox())!;
      await page.touchscreen.tap(mark.x - 4, mark.y + mark.height / 2);
      await expect(page.locator(".test-pin")).toHaveAttribute("data-tapped", "");
      expect(errors).toEqual([]);
    } finally { await page.close(); }
  });
});
