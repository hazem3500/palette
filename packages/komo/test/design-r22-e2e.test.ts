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

async function open(selector: string | null, phone: boolean, setup?: () => void, inspector = !phone) {
  const page = await browser.newPage(phone
    ? { viewport: { width: 390, height: 844 }, reducedMotion: "reduce", hasTouch: true, isMobile: true }
    : { viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(`${error.message}\n${error.stack}`));
  await page.goto(`${origin}/playground`);
  await page.waitForFunction(() => !!(window as any).palette);
  await openDesign(page);
  if (inspector) await expandSheet(page);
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
      const { page, errors } = await open("#hero-title", phone, undefined, true);
      const first = await active(page);
      expect(first, first).toMatch(/^inspector\|.*\|false$/);
      await page.keyboard.press("Tab");
      expect(await active(page)).toMatch(/^inspector\|/);
      // Select parent is the heading's first action, so step once more before going back.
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

  it("says what Enter and Space do on a corner handle and names the keys that resize it", async () => {
    const { page, errors } = await open("#hero-title", false);
    await page.keyboard.press("m");
    await page.keyboard.press("Tab");
    const handle = page.locator('.design-geometry__handle[aria-label="Resize top-left corner"]');
    await expect.poll(() => page.evaluate(`${shadow}.activeElement?.getAttribute("aria-label")`)).toBe("Resize top-left corner");
    expect(await handle.getAttribute("aria-description")).toMatch(/^Left, Right, Up and Down resize it by 1 pixel, Shift by 10/);
    for (const key of ["Enter", " "]) {
      await page.keyboard.press(key);
      await expect.poll(() => page.locator('.sr-only[aria-live="polite"]').textContent()).toBe("Resize top-left corner: use the arrow keys, Shift for 10 pixels");
    }
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps focus on the Design mode button when a second Escape closes the comments list, on a phone", async () => {
    const { page, errors } = await open(null, true);
    await page.keyboard.press("d");
    await page.keyboard.press("l");
    await page.getByRole("button", { name: "Close comments panel", exact: true }).waitFor();
    await openDesign(page);
    await page.locator("#hero-title").tap();
    await frames(page);
    await page.keyboard.press("Escape");
    expect(await active(page)).toMatch(/^chrome\|Exit design mode\|/);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Close comments panel", exact: true }).waitFor();
    const label = `(() => ${shadow}.activeElement?.getAttribute("aria-label") ?? null)()`;
    const first = await page.evaluate(label);
    expect(first).toMatch(/design mode/i);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    const state = await page.evaluate(`(() => { const n = ${shadow}.activeElement; return { body: document.activeElement === document.body, label: n?.getAttribute("aria-label") ?? null, shown: !!n && n.getClientRects().length > 0, toolbar: !!n?.closest(".toolbar") }; })()`) as { body: boolean; label: string | null; shown: boolean; toolbar: boolean };
    expect(state).toMatchObject({ body: false, shown: true, toolbar: true });
    expect(state.label).toBe(first);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("gives the Margins chip and the Snap button 44px hit areas on a phone without touching the header buttons", async () => {
    const { page, errors } = await open("#hero-title", true, undefined, true);
    const chip = await page.evaluate(`(() => {
      const root = ${shadow}, node = root.querySelector('.design-spacing__route[data-kind="margin"]');
      const r = node.getBoundingClientRect(), look = getComputedStyle(node), before = getComputedStyle(node, "::before");
      const own = (x, y) => root.elementFromPoint(x, y) === node;
      const mid = r.top + r.height / 2;
      const left = r.left - 15, right = r.right - 1;
      const neighbour = node.nextElementSibling.getBoundingClientRect();
      return { width: r.width, height: r.height, before: before.width, hitLeft: own(left, mid), hitRight: own(right, mid), leftOf: neighbour.left >= r.right, ownLeft: parseFloat(before.left) };
    })()`) as { width: number; height: number; before: string; hitLeft: boolean; hitRight: boolean; leftOf: boolean; ownLeft: number };
    expect(chip.height).toBe(44);
    expect(chip.width).toBe(28);
    expect(chip.before).toBe("44px");
    expect(chip.hitLeft && chip.hitRight && chip.leftOf).toBe(true);
    // The button only shows for grid children, so its box is read hidden too.
    const snap = await page.evaluate(`(() => {
      const button = [...${shadow}.querySelectorAll(".design-geometry-note button")].find(node => node.textContent === "Snap to grid tracks");
      const style = getComputedStyle(button);
      return { height: style.minHeight, width: style.minWidth };
    })()`);
    expect(snap).toEqual({ height: "44px", width: "44px" });
    expect(errors).toEqual([]);
    await page.close();
  });

  it("gives every bottom toolbar button a 44px-wide hit area on a phone", async () => {
    const { page, errors } = await open(null, true);
    const widths = await page.evaluate(`[...${shadow}.querySelectorAll(".toolbar .morphing-menu__shortcut")].filter(n => n.getClientRects().length).map(n => Math.round(n.getBoundingClientRect().width))`) as number[];
    expect(widths.length).toBeGreaterThan(3);
    for (const width of widths) expect(width).toBeGreaterThanOrEqual(44);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("walks Escape from a moved selection to the inspector title, then the toolbar, never the page, on desktop", async () => {
    const { page, errors } = await open("#hero-title", false);
    await page.keyboard.press("m");
    await page.keyboard.press("Alt+ArrowRight");
    await frames(page);
    const where = () => page.evaluate(`(() => { const n = ${shadow}.activeElement; return { body: document.activeElement === document.body, label: n?.getAttribute("aria-label") ?? null, cls: n?.className ?? null, shown: !!n && n.getClientRects().length > 0, toolbar: !!n?.closest(".toolbar") }; })()`) as Promise<{ body: boolean; label: string | null; cls: string | null; shown: boolean; toolbar: boolean }>;
    await page.keyboard.press("Escape");
    await frames(page);
    expect((await where()).cls).toContain("design-inspector__target");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    expect(await where()).toMatchObject({ toolbar: true, shown: true, label: "Design mode" });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    expect(await where()).toMatchObject({ body: false, toolbar: true, shown: true });
    expect(errors).toEqual([]);
    await page.close();
  });
});
