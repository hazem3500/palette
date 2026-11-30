import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDesign } from "./design-e2e";

// On a phone a tap outside a spacing handle's visible 44px box selects the element under it, even inside the handle's extended area.
const chrome = [process.env.KOMO_E2E_CHROME, "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path): path is string => !!path && existsSync(path));
let directory: string, origin: string;
let server: Server, browser: Browser, playground = "";

beforeAll(async () => {
  if (!chrome) return;
  playground = (await readFile(resolve("playground/index.html"), "utf8")).replace("/fixture.js", "/entry.js");
  directory = await mkdtemp(join(tmpdir(), "komo-tap-through-"));
  await build({
    stdin: { contents: `
      import { initPalette } from ${JSON.stringify(resolve("src/index.ts"))};
      window.fetch=async()=>Response.json({threads:[],guests:true});
      window.palette=initPalette({endpoint:location.origin,project:'tap-through',repo:'example/review',branch:'fixture',restoreOpen:false,pollInterval:60000,design:{}});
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

describe.skipIf(!chrome)("Design mode taps near spacing handles", () => {
  it("selects the card under a tap that is outside the Bottom margin handle's box", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce", hasTouch: true, isMobile: true });
    page.setDefaultTimeout(5000);
    await page.goto(`${origin}/playground`);
    await page.waitForFunction(() => !!(window as any).palette);
    await openDesign(page);
    await page.evaluate(() => scrollTo(0, 0));
    await page.locator("#cta").tap();
    await page.locator(".design-inspector .design-inspector__controls").waitFor({ state: "attached" });
    await frames(page);
    const probe = await page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      const handle = root.querySelector<HTMLElement>(".design-spacing__handle[data-kind=margin][data-side=bottom]")!;
      const box = handle.getBoundingClientRect();
      const card = document.querySelector("#kpi-revenue")!.getBoundingClientRect();
      // A point of the card's middle that lies outside the handle's 44px box.
      const x = card.left + card.width / 2, y = card.top + card.height / 2;
      const top = root.elementFromPoint(x, y);
      return { box: [box.left, box.top, box.right, box.bottom], card: [card.left, card.top, card.right, card.bottom], x, y, outside: x < box.left || x > box.right || y < box.top || y > box.bottom, top: top?.className ?? null };
    });
    expect(probe.outside).toBe(true);
    await page.touchscreen.tap(probe.x, probe.y);
    await frames(page);
    const frame = await page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      const r = root.querySelector(".design-geometry__frame")!.getBoundingClientRect(), c = document.querySelector("#kpi-revenue")!.getBoundingClientRect();
      return [r.left - c.left, r.top - c.top, r.right - c.right, r.bottom - c.bottom].map(Math.abs);
    });
    expect(Math.max(...frame)).toBeLessThan(2);
    await page.close();
  });
});
