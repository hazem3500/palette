import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDesign } from "./design-e2e";

// Margin handles stay clear of text and their own box, padding handles give way to text, and the keys speak and undo as one step.
const chrome = [process.env.KOMO_E2E_CHROME, "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path): path is string => !!path && existsSync(path));
let directory: string, origin: string;
let server: Server, browser: Browser, playground = "";

beforeAll(async () => {
  if (!chrome) return;
  playground = (await readFile(resolve("playground/index.html"), "utf8")).replace("/fixture.js", "/entry.js");
  directory = await mkdtemp(join(tmpdir(), "komo-spacing-fixes-"));
  await build({
    stdin: { contents: `
      import { initPalette } from ${JSON.stringify(resolve("src/index.ts"))};
      window.fetch=async()=>Response.json({threads:[],guests:true});
      window.palette=initPalette({endpoint:location.origin,project:'spacing-fixes',repo:'example/review',branch:'fixture',restoreOpen:false,pollInterval:60000,design:{}});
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
const focusHandle = (page: Page, label: string) => page.evaluate(label => {
  const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
  const node = [...root.querySelectorAll<HTMLElement>(".design-spacing__handle")].find(n => n.getAttribute("aria-label") === label && n.getClientRects().length);
  if (!node) throw new Error(`no ${label} handle`);
  node.focus();
}, label);

const marginTop = (page: Page, selector: string) => page.evaluate(selector => parseFloat(getComputedStyle(document.querySelector(selector)!).marginTop), selector);

describe.skipIf(!chrome)("Design mode spacing handles", () => {
  it("keeps phone margin handles and their lines off text and the element's own box", async () => {
    for (const selector of ["#hero-title", "#kpi-customers", ".pill.warn", "#cta"]) {
      const { page, errors } = await open(selector, true);
      const result = await page.evaluate(selector => {
        const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
        const host = root.host, el = document.querySelector(selector)!.getBoundingClientRect();
        const texts: DOMRect[] = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (!node.textContent?.trim() || host.contains(node) || (node.parentElement && ["SCRIPT", "STYLE"].includes(node.parentElement.tagName))) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          texts.push(...[...range.getClientRects()].filter(r => r.width && r.height));
        }
        const hit = (a: { l: number; r: number; t: number; b: number }, r: DOMRect, pad: number) => a.l - pad < r.right && r.left < a.r + pad && a.t - pad < r.bottom && r.top < a.b + pad;
        const handles = [...root.querySelectorAll<HTMLElement>('.design-spacing__handle[data-kind="margin"]')].filter(node => node.getClientRects().length).map(node => {
          const box = node.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
          const across = node.dataset.side === "top" || node.dataset.side === "bottom", w = across ? 18 : 5, h = across ? 5 : 18;
          const pill = { l: x - w / 2, r: x + w / 2, t: y - h / 2, b: y + h / 2 };
          const top = root.elementFromPoint(x, y);
          return {
            side: node.dataset.side,
            insideOwnBox: x > el.left && x < el.right && y > el.top && y < el.bottom,
            onText: texts.some(r => hit(pill, r, 2)),
            own: !!top && node.contains(top),
            onScreen: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
          };
        });
        // Every drawn connector is horizontal or vertical: its matrix has no skew between the axes.
        const lines = [...root.querySelectorAll<HTMLElement>(".design-spacing__link")].filter(node => !node.hidden).map(node => {
          const m = new DOMMatrix(getComputedStyle(node).transform);
          return Math.min(Math.abs(m.b), Math.abs(m.a)) < 0.01;
        });
        return { handles, lines };
      }, selector);
      expect(result.handles.filter(h => h.insideOwnBox), selector).toEqual([]);
      expect(result.handles.filter(h => h.onText), selector).toEqual([]);
      expect(result.handles.filter(h => !h.own || !h.onScreen), selector).toEqual([]);
      expect(result.lines.filter(straight => !straight), selector).toEqual([]);
      expect(errors).toEqual([]);
      await page.close();
    }
  });

  it("hides a phone margin handle that has no clear spot", async () => {
    // The card is as wide as the screen: nothing beside it is clear, so no side handle is shown (the sheet's margin field still sets it).
    const { page } = await open("#kpi-customers", true);
    const sides = await page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      return [...root.querySelectorAll<HTMLElement>('.design-spacing__handle[data-kind="margin"]')].filter(node => node.getClientRects().length).map(node => node.dataset.side);
    });
    expect(sides).not.toContain("left");
    expect(sides).not.toContain("right");
    await page.close();
  });

  it("drops the phone padding handle where the text fills the box, keeps it on a roomy box", async () => {
    const title = await open("#hero-title", true);
    const has = (page: Page) => page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      return [...root.querySelectorAll<HTMLElement>('.design-spacing__handle[data-kind="padding"]')].filter(node => node.getClientRects().length).length;
    });
    expect(await has(title.page)).toBe(0);
    await title.page.close();
    // The same headline given room around its one line gets it back.
    const roomy = await open("#hero-title", true, () => { Object.assign((document.querySelector("#hero-title") as HTMLElement).style, { height: "140px", width: "300px" }); });
    expect(await has(roomy.page)).toBeGreaterThan(0);
    await roomy.page.close();
  });

  it("names each spacing handle as a slider with its value, orientation and help", async () => {
    const { page, errors } = await open("#hero-title", false);
    const read = () => page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      return [...root.querySelectorAll<HTMLElement>(".design-spacing__handle")].filter(node => node.getClientRects().length).map(node => ({
        label: node.getAttribute("aria-label"), role: node.getAttribute("role"), orientation: node.getAttribute("aria-orientation"),
        now: node.getAttribute("aria-valuenow"), min: node.getAttribute("aria-valuemin"), text: node.getAttribute("aria-valuetext"),
        description: node.getAttribute("aria-description"), pressed: node.hasAttribute("aria-pressed"), side: node.dataset.side,
      }));
    });
    const handles = await read();
    expect(handles.length).toBeGreaterThanOrEqual(4);
    for (const h of handles) {
      expect(h.role, h.label ?? "").toBe("slider");
      expect(h.orientation, h.label ?? "").toBe(h.side === "left" || h.side === "right" ? "horizontal" : "vertical");
      expect(h.min).toBe("0");
      expect(h.pressed, `${h.label} has no aria-pressed`).toBe(false);
      expect(h.text, h.label ?? "").toBe(`${h.label} ${h.now}px`);
      expect(h.description, h.label ?? "").toMatch(/Shift/);
    }
    const top = handles.find(h => h.label === "Top margin")!;
    expect(top.now).toBe(String(await marginTop(page, "#hero-title")));
    expect(top.description).toContain("Up or Down");
    expect(handles.find(h => h.label === "Left margin")!.description).toContain("Left or Right");
    expect(errors).toEqual([]);
    await page.close();
  });

  it("says which way an edge moves when the other axis' arrow is pressed, and announces changes", async () => {
    const { page, errors } = await open("#hero-title", false);
    const spoken = () => page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      return [...root.querySelectorAll("[aria-live]"), ...document.querySelectorAll("[aria-live]")].map(node => node.textContent).join("|");
    });
    await focusHandle(page, "Top margin");
    const before = await marginTop(page, "#hero-title");
    await page.keyboard.press("Shift+ArrowRight");
    expect(await marginTop(page, "#hero-title")).toBe(before);
    await expect.poll(spoken).toContain("Top margin moves with Up and Down");
    await page.keyboard.press("Shift+ArrowUp");
    await expect.poll(spoken).toContain(`Top margin ${before + 10}`);
    expect(await marginTop(page, "#hero-title")).toBe(before + 10);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("shows a small Fine: 1px note by the readout while fine mode is on", async () => {
    const { page, errors } = await open("#hero-title", false);
    const note = () => page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      const node = root.querySelector<HTMLElement>('.design-spacing__label[data-kind="note"]')!;
      return node.getClientRects().length ? node.textContent : "";
    });
    await focusHandle(page, "Top margin");
    expect(await note()).toBe("");
    await page.keyboard.press("Enter");
    await expect.poll(note).toBe("Fine: 1px");
    const before = await marginTop(page, "#hero-title");
    await page.keyboard.press("ArrowUp");
    expect(await marginTop(page, "#hero-title")).toBe(before + 1);
    await page.keyboard.press("Escape");
    await expect.poll(note).toBe("");
    expect(errors).toEqual([]);
    await page.close();
  });

  it("makes twenty repeated key presses on one handle a single undo step", async () => {
    const { page, errors } = await open("#hero-title", false);
    await focusHandle(page, "Top margin");
    const start = await marginTop(page, "#hero-title");
    for (let i = 0; i < 20; i++) await page.keyboard.press("Shift+ArrowUp");
    expect(await marginTop(page, "#hero-title")).toBe(start + 200);
    // A pause of half a second closes the step, so the next press is a new one.
    await page.waitForTimeout(700);
    await page.keyboard.press("Shift+ArrowUp");
    expect(await marginTop(page, "#hero-title")).toBe(start + 210);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => marginTop(page, "#hero-title")).toBe(start + 200);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => marginTop(page, "#hero-title")).toBe(start);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect.poll(() => marginTop(page, "#hero-title")).toBe(start + 200);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("applies the key at once and updates the readout and handle on the next frame", async () => {
    const { page, errors } = await open("#hero-title", false);
    await focusHandle(page, "Top margin");
    const start = await marginTop(page, "#hero-title");
    const result = await page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      const node = root.activeElement as HTMLElement;
      const margin = () => parseFloat(getComputedStyle(document.querySelector("#hero-title")!).marginTop);
      node.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", shiftKey: true, bubbles: true, composed: true, cancelable: true }));
      const sync = { margin: margin(), now: node.getAttribute("aria-valuenow") };
      return new Promise<{ sync: typeof sync; later: string | null }>(done => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => done({ sync, later: node.getAttribute("aria-valuenow") })))));
    });
    expect(result.sync.margin).toBe(start + 10);
    expect(result.sync.now).toBe(String(start));
    expect(result.later).toBe(String(start + 10));
    expect(errors).toEqual([]);
    await page.close();
  });
});
