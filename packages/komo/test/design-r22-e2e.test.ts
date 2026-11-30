import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expandSheet, openDesign } from "./design-e2e";

const chrome = [process.env.KOMO_E2E_CHROME, "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path): path is string => !!path && existsSync(path));
let directory: string, origin: string;
let server: Server, browser: Browser, playground = "";

beforeAll(async () => {
  if (!chrome) return;
  playground = (await readFile(resolve("playground/index.html"), "utf8")).replace("/fixture.js", "/entry.js");
  directory = await mkdtemp(join(tmpdir(), "komo-r22-"));
  await build({
    stdin: { contents: `
      import { initPalette } from ${JSON.stringify(resolve("src/index.ts"))};
      window.fetch=async()=>Response.json({threads:[],guests:true});
      window.palette=initPalette({endpoint:location.origin,project:'r22',repo:'example/review',branch:'fixture',restoreOpen:false,pollInterval:60000,design:{}});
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

async function open(selector: string | null, phone: boolean, setup?: () => void) {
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
  if (selector) {
    if (phone) await page.locator(selector).tap(); else await page.locator(selector).click();
    await page.locator(".design-inspector .design-inspector__controls").waitFor({ state: "attached" });
  }
  await frames(page);
  return { page, errors };
}

const active = (page: Page) => page.evaluate(`(() => { const n = ${shadow}.activeElement; return n ? (n.closest(".design-inspector") ? "inspector" : n.closest(".toolbar,.sidebar") ? "chrome" : "other") + "|" + (n.getAttribute("aria-label") || n.className || n.tagName) + "|" + n.matches(":focus-visible") : "none"; })()`) as Promise<string>;

describe.skipIf(!chrome)("Design mode review fixes, round 22", () => {
  for (const phone of [false, true]) {
    it(`${phone ? "taps" : "clicks"} an element and Tab reaches the inspector's controls next, with no focus ring`, async () => {
      const { page, errors } = await open("#hero-title", phone);
      const first = await active(page);
      expect(first, first).toMatch(/^inspector\|.*\|false$/);
      await page.keyboard.press("Tab");
      expect(await active(page)).toMatch(/^inspector\|/);
      await page.keyboard.press("Shift+Tab");
      expect(await active(page)).toMatch(/^inspector\|/);
      expect(errors).toEqual([]);
      await page.close();
    });
  }

  it("keeps focus on a visible toolbar control through a second Escape", async () => {
    const { page, errors } = await open("#hero-title", false);
    await page.keyboard.press("Escape");
    await frames(page);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    const state = await page.evaluate(`(() => { const n = ${shadow}.activeElement; return { body: document.activeElement === document.body, shown: !!n && n.getClientRects().length > 0 }; })()`);
    expect(state).toEqual({ body: false, shown: true });
    expect(errors).toEqual([]);
    await page.close();
  });

  it("gives the Margins chip a spot where every point of it is its own, on a phone", async () => {
    // The title sits low in the view, so the spots under and inside it fall behind the folded sheet.
    const { page, errors } = await open("#hero-title", true, () => { scrollBy(0, document.querySelector("#hero-title")!.getBoundingClientRect().top - 540); });
    await page.waitForTimeout(500);
    const result = await page.evaluate(`(() => {
      const root = ${shadow}, chip = root.querySelector('.design-spacing__route[data-kind="margin"]');
      if (!chip || chip.hidden) return { shown: false, covered: [] };
      const r = chip.getBoundingClientRect(), covered = [];
      // Every point of its box, rounded corners included, is the chip's own.
      for (const fx of [.02, .15, .5, .85, .98]) for (const fy of [.03, .25, .5, .75, .97]) {
        const hit = root.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
        if (hit !== chip) covered.push([fx, fy, hit?.className || hit?.tagName]);
      }
      return { shown: true, covered };
    })()`) as { shown: boolean; covered: unknown[] };
    expect(result.shown).toBe(true);
    expect(result.covered).toEqual([]);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("gives the Keyboard shortcuts button a 44px tap area on a phone", async () => {
    const { page, errors } = await open(null, true);
    await expandSheet(page);
    const hits = await page.evaluate(`(async () => {
      const root = ${shadow}, help = root.querySelector(".design-inspector__help");
      help.scrollIntoView({ block: "center" });
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      const r = help.getBoundingClientRect(), x = r.left + r.width / 2, mid = r.top + r.height / 2;
      return [mid - 21, mid + 21].map(y => root.elementFromPoint(x, y) === help);
    })()`);
    expect(hits).toEqual([true, true]);
    expect(errors).toEqual([]);
    await page.close();
  });
});
