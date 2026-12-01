import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDesign, waitForInspector } from "./design-e2e";

// Handles are standard sliders: arrows adjust, Tab walks them, undo keeps focus; a pin never sits under the folded sheet; hidden margin handles have a route to the fields.
const chrome = [process.env.KOMO_E2E_CHROME, "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path): path is string => !!path && existsSync(path));
let directory: string, origin: string;
let server: Server, browser: Browser, playground = "";

beforeAll(async () => {
  if (!chrome) return;
  playground = (await readFile(resolve("playground/index.html"), "utf8")).replace("/fixture.js", "/entry.js");
  directory = await mkdtemp(join(tmpdir(), "komo-slider-keys-"));
  await build({
    stdin: { contents: `
      import { initPalette } from ${JSON.stringify(resolve("src/index.ts"))};
      window.fetch=async()=>Response.json({threads:[],guests:true});
      window.palette=initPalette({endpoint:location.origin,project:'slider-keys',repo:'example/review',branch:'fixture',restoreOpen:false,pollInterval:60000,design:{}});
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

/** Opens the playground in Design mode and selects `selector`, on a phone at 100% or a desktop window. */
async function open(selector: string, phone: boolean, prepare?: () => void) {
  const page = await browser.newPage(phone
    ? { viewport: { width: 390, height: 844 }, reducedMotion: "reduce", hasTouch: true, isMobile: true }
    : { viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(`${error.message}\n${error.stack}`));
  await page.goto(`${origin}/playground`);
  await page.waitForFunction(() => !!(window as any).palette);
  await openDesign(page);
  if (phone) {
    await page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      [...root.querySelectorAll<HTMLElement>("button")].find(button => button.textContent === "Use 100%")?.click();
    });
    await frames(page);
  }
  if (prepare) await page.evaluate(prepare);
  await page.evaluate(() => scrollTo(0, 0));
  if (phone) await page.locator(selector).tap(); else await page.locator(selector).click();
  await page.locator(".design-inspector .design-inspector__controls").waitFor({ state: "attached" });
  await frames(page);
  return { page, errors };
}

/** Focuses the margin or padding handle with this label, as a keyboard user's Tab and arrows would. */
const focusHandle = async (page: Page, label: string) => { await frames(page); await page.evaluate(label => {
  const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
  const node = [...root.querySelectorAll<HTMLElement>(".design-spacing__handle")].find(n => n.getAttribute("aria-label") === label && n.getClientRects().length);
  if (!node) throw new Error(`no ${label} handle`);
  node.focus();
}, label); };

const marginTop = (page: Page, selector: string) => page.evaluate(selector => parseFloat(getComputedStyle(document.querySelector(selector)!).marginTop), selector);


const active = (page: Page) => page.evaluate(() => {
  const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
  const node = root.activeElement as HTMLElement | null;
  return node ? `${node.getAttribute("aria-label")}|${node.getAttribute("role")}|${node.getClientRects().length ? "shown" : "hidden"}` : "none";
});

describe.skipIf(!chrome)("Design mode slider keys", () => {
  it("keeps the selection and focus on the same handle through undo and redo", async () => {
    const { page, errors } = await open("#hero-title", false);
    await focusHandle(page, "Top margin");
    const start = await marginTop(page, "#hero-title");
    // Straight after the presses, before the frame that follows them: Undo must already work.
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => marginTop(page, "#hero-title")).toBe(start);
    await frames(page);
    expect(await active(page)).toBe("Top margin|slider|shown");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect.poll(() => marginTop(page, "#hero-title")).toBe(start + 3);
    await frames(page);
    expect(await active(page)).toBe("Top margin|slider|shown");
    expect(errors).toEqual([]);
    await page.close();
  });

  it("hides a comment pin that crosses the open phone inspector, grab strip included", async () => {
    const { page, errors } = await open("#hero-title", true);
    await waitForInspector(page);
    const state = () => page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      const sheet = root.querySelector<HTMLElement>(".design-inspector")!.getBoundingClientRect();
      let pin = root.querySelector<HTMLElement>(".test-pin");
      if (!pin) {
        pin = document.createElement("button");
        pin.className = "pin test-pin";
        // Its box ends 6px into the sheet's top edge, where the grab target starts.
        Object.assign(pin.style, { left: "40px", top: `${sheet.top - 28}px`, width: "34px", height: "34px" });
        root.querySelector(".pins")!.append(pin);
      }
      const box = pin.getBoundingClientRect();
      return { overlaps: box.bottom > sheet.top && box.top < sheet.bottom, hidden: getComputedStyle(pin).visibility === "hidden" || pin.hasAttribute("data-covered") };
    });
    await state();
    await page.evaluate(() => dispatchEvent(new Event("resize")));
    await frames(page);
    await expect.poll(async () => { const now = await state(); return now.overlaps ? now.hidden : true; }).toBe(true);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("adjusts by 1px (10 with Shift) without moving focus, and Tab walks the handles, leaving at the ends", async () => {
    const { page, errors } = await open("#hero-title", false);
    await focusHandle(page, "Top margin");
    const start = await marginTop(page, "#hero-title");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Shift+ArrowUp");
    expect(await marginTop(page, "#hero-title")).toBe(start + 11);
    await page.keyboard.press("ArrowDown");
    expect(await marginTop(page, "#hero-title")).toBe(start + 10);
    expect(await active(page)).toBe("Top margin|slider|shown");
    const description = await page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      const node = root.activeElement!;
      return { text: node.getAttribute("aria-description"), pressed: node.hasAttribute("aria-pressed"), max: node.getAttribute("aria-valuemax") };
    });
    expect(description.text).toContain("Tab moves to the next handle");
    expect(description.pressed).toBe(false);
    // Tab moves to another handle (never out of the group mid-way); Shift+Tab goes back.
    await page.keyboard.press("Tab");
    const second = await active(page);
    expect(second).not.toBe("Top margin|slider|shown");
    expect(second).toMatch(/\|(slider|button)\|shown$/);
    await page.keyboard.press("Shift+Tab");
    expect(await active(page)).toBe("Top margin|slider|shown");
    // Escape from a handle returns to the selection.
    await focusHandle(page, "Top margin");
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      return (root.activeElement as HTMLElement | null)?.className ?? "none";
    })).toContain("design-geometry__frame");
    // Past the last handle, Tab leaves the group.
    const left = await page.evaluate(async () => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      const handles = [...root.querySelectorAll<HTMLElement>(".design-spacing__handle, .design-geometry__handle")].filter(n => n.getClientRects().length);
      return handles.length;
    });
    for (let i = 0; i < left + 1; i++) await page.keyboard.press("Tab");
    expect(await active(page)).not.toMatch(/\|(slider|button)\|shown$/);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("offers a Margins chip when a phone margin handle has no spot, and it opens the side fields", async () => {
    const { page, errors } = await open("#kpi-customers", true);
    const chip = page.locator('.design-spacing__route[data-kind="margin"]');
    await chip.waitFor({ state: "visible" });
    expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.waitForTimeout(450);
    await chip.tap();
    await frames(page);
    const state = await page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      const node = root.activeElement as HTMLElement | null;
      return { field: node?.closest("[data-field-property]")?.getAttribute("data-field-property"), inspectorOpen: root.querySelector(".design-inspector")!.getAttribute("aria-hidden") === "false" };
    });
    expect(state).toEqual({ field: "margin-left", inspectorOpen: true });
    expect(errors).toEqual([]);
    await page.close();
  });
  it("announces what undo and redo changed", async () => {
    const { page, errors } = await open("#hero-title", false);
    await focusHandle(page, "Top margin");
    const start = await marginTop(page, "#hero-title");
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => page.locator('.sr-only[aria-live="polite"]').textContent()).toBe(`Undid margin top, ${start}px`);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect.poll(() => page.locator('.sr-only[aria-live="polite"]').textContent()).toBe(`Redid margin top, ${start + 3}px`);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("shows the value with px beside the hovered handle, outside the selection outline", async () => {
    const { page, errors } = await open("#hero-title", false);
    const handle = page.locator('.design-spacing__handle[aria-label="Top margin"]');
    await handle.hover();
    await frames(page);
    const value = page.locator(".design-spacing__label:visible");
    expect(await value.textContent()).toMatch(/^\d+(\.\d+)?px$/);
    const [v, h, target] = [await value.boundingBox(), await handle.boundingBox(), await page.locator("#hero-title").boundingBox()];
    // Clear of the outline, and within a handle's width of the handle itself.
    expect(v!.y + v!.height).toBeLessThanOrEqual(target!.y + 1);
    expect(Math.hypot(v!.x + v!.width / 2 - (h!.x + h!.width / 2), v!.y + v!.height / 2 - (h!.y + h!.height / 2))).toBeLessThanOrEqual(h!.height + 24);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps phone handles off the sticky header and joins any handle that is not on its edge", async () => {
    const { page, errors } = await open("h1", true);
    const state = await page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      const bars = [...document.querySelectorAll<HTMLElement>("body *")].filter(n => ["fixed", "sticky"].includes(getComputedStyle(n).position) && !n.contains(document.querySelector("h1")) && n.getBoundingClientRect().height < 200).map(n => n.getBoundingClientRect());
      const handles = [...root.querySelectorAll<HTMLElement>(".design-spacing__handle")].filter(n => n.getClientRects().length).map(n => ({ label: n.getAttribute("aria-label"), box: n.getBoundingClientRect() }));
      const links = [...root.querySelectorAll<HTMLElement>(".design-spacing__link")].filter(n => !n.hidden).length;
      const target = document.querySelector("h1")!.getBoundingClientRect();
      const overlap = handles.filter(h => bars.some(b => h.box.left < b.right && b.left < h.box.right && h.box.top < b.bottom && b.top < h.box.bottom)).map(h => h.label);
      const apart = handles.filter(h => (h.label ?? "").endsWith("margin") && Math.min(Math.abs(h.box.bottom - target.top), Math.abs(h.box.top - target.bottom), Math.abs(h.box.right - target.left), Math.abs(h.box.left - target.right)) > 2).length;
      return { overlap, links, apart };
    });
    expect(state.overlap).toEqual([]);
    expect(state.links).toBeGreaterThanOrEqual(state.apart);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("reads the page's text once for a whole phone drag", async () => {
    const { page, errors } = await open("#hero-title", true);
    await page.evaluate(() => { (window as any).passes = 0; const make = document.createTreeWalker.bind(document); document.createTreeWalker = ((...args: Parameters<Document["createTreeWalker"]>) => { (window as any).passes++; return make(...args); }) as never; });
    const box = (await page.locator(".design-spacing__handle:visible").first().boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    const times: number[] = [];
    for (let i = 1; i <= 24; i++) { await page.mouse.move(box.x + box.width / 2 + i, box.y + box.height / 2 + i); const t = Date.now(); await frames(page); times.push(Date.now() - t); }
    const during = await page.evaluate(() => (window as any).passes);
    await page.mouse.up();
    expect(during).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
    await page.close();
  });
});
