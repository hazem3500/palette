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
  it("keeps Design controls within reach after changing Frame zoom with the inspector open", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    const bar = page.locator(".design-quickbar");
    const stage = page.locator(".frame-scale");
    const active = () => inRoot<string>(page, 'root => root.activeElement?.className');
    const layers = page.locator(".design-geometry, .design-spacing");
    try {
      await page.goto(`${origin}/playground`);
      await page.keyboard.press("d");
      await page.locator("#kpi-revenue").click({ position: { x: 150, y: 20 } });
      await page.getByRole("button", { name: "Open the full inspector" }).click();
      await expect.poll(active).toBe("design-inspector__heading");
      await expect.poll(() => stage.textContent()).toBe("100%");
      await page.keyboard.press("Shift+Digit1");
      await expect.poll(() => stage.textContent()).toBe("67%");
      await page.keyboard.press("Shift+Digit0");
      await expect.poll(() => stage.textContent()).toBe("100%");
      expect((await page.locator("#kpi-revenue").boundingBox())!.x).toBeLessThan(24);
      await expect.poll(() => layers.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).clipPath.endsWith("24px)")))).toEqual([true, true]);
      await bar.waitFor();
      const inspector = page.getByRole("dialog", { name: "Design mode inspector" });
      const quick = await inRoot<Box>(page, 'root => root.querySelector(".design-quickbar").getBoundingClientRect().toJSON()');
      expect(quick.right).toBeLessThan((await inspector.boundingBox())!.x);
      expect(await active()).toBe("design-inspector__heading");
      await page.keyboard.press("F2");
      expect(await inRoot<boolean>(page, 'root => !!root.activeElement?.closest(".design-quickbar")')).toBe(true);

      await page.setViewportSize({ width: 770, height: 800 });
      await inspector.getByRole("button", { name: "Select parent section" }).click();
      await frames(page);
      await bar.waitFor({ state: "hidden" });
      await inspector.getByRole("button", { name: "Close inspector" }).click();
      await bar.waitFor();
      await expect.poll(active).toBe("design-geometry__frame");
      expect(await page.locator(".design-inspector__target").textContent()).toBe("section");
      await expect.poll(() => layers.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).clipPath))).toEqual(["none", "none"]);
    } finally { await page.close(); }
  });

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
});
