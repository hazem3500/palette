import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDesign } from "./design-e2e";

// While a spacing handle is dragged, the handles stay in the slots they had at pointer-down; they are placed again once, on release.
const chrome = [process.env.KOMO_E2E_CHROME, "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path): path is string => !!path && existsSync(path));
let directory: string, origin: string;
let server: Server, browser: Browser, playground = "";

beforeAll(async () => {
  if (!chrome) return;
  playground = (await readFile(resolve("playground/index.html"), "utf8")).replace("/fixture.js", "/entry.js");
  directory = await mkdtemp(join(tmpdir(), "komo-drag-freeze-"));
  await build({
    stdin: { contents: `
      import { initPalette } from ${JSON.stringify(resolve("src/index.ts"))};
      window.fetch=async()=>Response.json({threads:[],guests:true});
      window.palette=initPalette({endpoint:location.origin,project:'drag-freeze',repo:'example/review',branch:'fixture',restoreOpen:false,pollInterval:60000,design:{}});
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


/** Every handle's transform, in a fixed order. */
const slots = (page: Page) => page.evaluate(() => {
  const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
  return [...root.querySelectorAll<HTMLElement>(".design-spacing__handle")].map(n => `${n.getAttribute("aria-label")}@${n.style.transform}`).join("|");
});
const dragged = (page: Page) => page.evaluate(() => {
  const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
  return root.querySelector(".design-spacing__handle[data-active]")?.getAttribute("aria-valuenow") ?? null;
});
const grown = (page: Page) => page.evaluate(() => parseFloat(getComputedStyle(document.querySelector("#hero-title")!).marginBottom));

/** Adds up the animation-frame work of each frame from now on (Design mode's paint is the heavy part of a move's frame). */
const timeFrames = (page: Page) => page.evaluate(() => {
  const totals = new Map<number, number>(), handlers: number[] = [];
  (window as any).__frameTimes = totals;
  (window as any).__handlers = handlers;
  // The capture listener runs before the handle's own; the bubble one after it: the gap is the move handler.
  let began = 0;
  window.addEventListener("pointermove", () => { began = performance.now(); }, { capture: true });
  window.addEventListener("pointermove", () => { if ((window as any).__timing) handlers.push(performance.now() - began); });
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (callback: FrameRequestCallback) => raf(stamp => {
    const t = performance.now();
    callback(stamp);
    if ((window as any).__timing) totals.set(stamp, (totals.get(stamp) ?? 0) + performance.now() - t);
  });
});
const stats = async (page: Page) => {
  const times = (await page.evaluate(() => [...((window as any).__frameTimes as Map<number, number>).values()])).sort((a, b) => a - b);
  const handlers = (await page.evaluate(() => (window as any).__handlers as number[])).sort((a, b) => a - b);
  const pick = (list: number[], at: number) => list[Math.min(list.length - 1, Math.floor(list.length * at))];
  return { median: pick(times, 0.5), p95: pick(times, 0.95), n: times.length, handlerMedian: pick(handlers, 0.5), handlerP95: pick(handlers, 0.95) };
};

async function dragBottom(page: Page, phone: boolean, moves: number, watch: (during: string[]) => Promise<void> | void) {
  const handle = page.locator('.design-spacing__handle[data-kind=margin][data-side=bottom]');
  await handle.waitFor({ state: "attached" });
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  const cdp = phone ? await page.context().newCDPSession(page) : undefined;
  const touch = (type: string, dy: number) => cdp!.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: y + dy }] });
  if (phone) await touch("touchStart", 0); else { await page.mouse.move(x, y); await page.mouse.down(); }
  await frames(page);
  const during: string[] = [];
  await page.evaluate(() => { (window as any).__timing = true; });
  for (let i = 1; i <= moves; i++) {
    const dy = (i * 120) / moves;
    if (phone) await touch("touchMove", dy); else await page.mouse.move(x, y + dy);
    await frames(page);
    during.push(await slots(page));
  }
  await page.evaluate(() => { (window as any).__timing = false; });
  await watch(during);
  if (phone) await touch("touchEnd", 0); else await page.mouse.up();
  await frames(page);
}

describe.skipIf(!chrome)("Design mode drag placement", () => {
  // A held padding handle resizes the element; the selection outline and the resize frame follow it in each frame, not on the release.
  for (const phone of [false, true]) {
    it(`keeps the selection outline and resize frame on the element while a padding handle is held on ${phone ? "a phone" : "desktop"}`, async () => {
      const { page, errors } = await open("#kpi-revenue", phone);
      const handles = page.locator(".design-spacing__handle[data-kind=padding]:not([hidden])");
      // A phone shows one all-sides handle; the desktop's bottom one grows the box too.
      const handle = phone ? handles.last() : page.locator(".design-spacing__handle[data-kind=padding][data-side=bottom]");
      const label = (await handle.getAttribute("aria-label"))!;
      const sign = /^(All|Top|Left)/.test(label) ? 1 : -1;
      const box = (await handle.boundingBox())!;
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      const cdp = phone ? await page.context().newCDPSession(page) : undefined;
      const across = /^(Left|Right)/.test(label);
      const to = (shift: number): [number, number] => across ? [x + shift, y] : [x, y + shift];
      const touch = (type: string, shift: number) => cdp!.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: to(shift)[0], y: to(shift)[1] }] });
      if (phone) await touch("touchStart", 0); else { await page.mouse.move(x, y); await page.mouse.down(); }
      await frames(page);
      const measure = () => page.evaluate(() => {
        const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
        const rect = (node: Element | null) => { const r = node!.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; };
        return { element: rect(document.querySelector("#kpi-revenue")), frame: rect(root.querySelector(".design-geometry__frame")), outline: rect(root.querySelector(".design-outline")) };
      });
      const start = await measure();
      for (const dy of [30, 60, 90]) {
        if (phone) await touch("touchMove", sign * dy); else await page.mouse.move(...to(sign * dy));
        await frames(page);
        const now = await measure();
        // The padding changed the box, and both the frame and the outline sit on its new edges.
        const size = (rect: number[]) => rect[2] - rect[0] + rect[3] - rect[1];
        expect(Math.abs(size(now.element) - size(start.element))).toBeGreaterThan(dy / 2);
        for (const edge of [0, 1, 2, 3]) {
          expect(Math.abs(now.frame[edge] - now.element[edge])).toBeLessThan(1.5);
          expect(Math.abs(now.outline[edge] - now.element[edge])).toBeLessThan(1.5);
        }
      }
      if (phone) await touch("touchEnd", 0); else await page.mouse.up();
      await frames(page);
      expect(errors).toEqual([]);
      await page.close();
    });
  }
  for (const phone of [false, true]) {
    it(`places handles once per drag, not per move, on ${phone ? "a phone" : "desktop"}`, async () => {
      const { page, errors } = await open("#hero-title", phone);
      await timeFrames(page);
      const before = await slots(page);
      const start = await grown(page);
      let held: string[] = [];
      await dragBottom(page, phone, 40, async during => {
        held = during;
        expect(await dragged(page)).not.toBeNull();
        // The dragged property's field follows the finger, and the phone's Margins chip stays away until release.
        const field = page.locator('.design-inspector [data-property="margin-bottom"]').first();
        expect(parseFloat(await field.inputValue())).toBeGreaterThan(60);
        expect(await page.locator('.design-spacing__route[data-kind="margin"]').isVisible()).toBe(false);
      });
      const { median, p95, n, handlerMedian, handlerP95 } = await stats(page);
      console.log(`drag-freeze ${phone ? "phone" : "desktop"} per move: handler median ${handlerMedian.toFixed(2)} p95 ${handlerP95.toFixed(2)} ms; frame work median ${median.toFixed(2)} p95 ${p95.toFixed(2)} ms (${n} frames)`);
      // The margin really grew with the drag.
      expect(await grown(page)).toBeGreaterThan(start + 60);
      // From the first move to the last, every handle kept the slot it was given when the drag began.
      expect(new Set(held).size).toBe(1);
      expect(held[0]).toBe(before);
      // Releasing places them again, for the new sizes.
      await expect.poll(() => slots(page)).not.toBe(before);
      expect(errors).toEqual([]);
      await page.close();
    });
  }
  // Redrawing hover outlines, laying the comment pins out again and toggling the element's transition are per-press and per-release work, never per-move.
  for (const phone of [false, true]) {
    it(`does hover hit-testing, pin relayout and transition switching once, not per move, while a handle is held on ${phone ? "a phone" : "desktop"}`, async () => {
      const { page, errors } = await open("#hero-title", phone);
      await page.evaluate(() => {
        const calls = { hover: 0, relayout: 0, transition: 0 };
        (window as any).__calls = calls;
        // Count from the press on: moving the mouse to the handle first is ordinary hovering.
        window.addEventListener("pointerdown", () => Object.assign(calls, { hover: 0, relayout: 0, transition: 0 }), { capture: true });
        // Hover outlines are drawn from the pointer-move handler, which reads each outlined element's style.
        const computed = window.getComputedStyle.bind(window);
        window.getComputedStyle = (element, pseudo) => { if (/\bonMove\b/.test(new Error().stack ?? "")) calls.hover++; return computed(element, pseudo); };
        const query = ShadowRoot.prototype.querySelector;
        // The comment-pin layer's relayout pass looks its overlays up by name.
        ShadowRoot.prototype.querySelector = function (this: ShadowRoot, selector: string) {
          if (/nudgePins|positionDialog|renderPins/.test(new Error().stack ?? "")) calls.relayout++;
          return query.call(this, selector);
        } as typeof query;
        const set = CSSStyleDeclaration.prototype.setProperty;
        CSSStyleDeclaration.prototype.setProperty = function (this: CSSStyleDeclaration, name: string, value: string | null, priority?: string) {
          if (name === "transition") calls.transition++;
          return set.call(this, name, value, priority ?? "");
        };
      });
      const counts = () => page.evaluate(() => ({ ...(window as any).__calls }) as { hover: number; relayout: number; transition: number });
      let held = { hover: 0, relayout: 0, transition: 0 };
      await dragBottom(page, phone, 20, async () => { held = await counts(); });
      // The pins catch up once the handle is let go, a few frames after the release's own redraw.
      await expect.poll(async () => (await counts()).relayout).toBeGreaterThan(held.relayout);
      const released = await counts();
      console.log(`drag-hold ${phone ? "phone" : "desktop"} over 20 moves: ${JSON.stringify(held)}; after release: ${JSON.stringify(released)}`);
      // 20 moves, yet at most the press itself did any of it.
      expect(held.hover).toBe(0);
      expect(held.relayout).toBeLessThan(10);
      expect(held.transition).toBeLessThan(6);
      expect(errors).toEqual([]);
      await page.close();
    });
  }
  // Each frame of a held padding drag reads the page once, after its writes: one layout per move, the page's own, plus at most one forced on a phone.
  for (const phone of [false, true]) {
    it(`lays the page out about once per move while a padding handle is held on ${phone ? "a phone" : "desktop"}`, async () => {
      const { page, errors } = await open("#kpi-revenue", phone);
      const handle = page.getByRole("slider", { name: phone ? "All padding sides" : "Right padding" });
      const box = (await handle.boundingBox())!;
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Performance.enable");
      const layouts = async () => (await cdp.send("Performance.getMetrics")).metrics.find(metric => metric.name === "LayoutCount")!.value;
      const touch = (type: string, shift: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: y + shift, id: 1 }] });
      if (phone) await touch("touchStart", 0); else { await page.mouse.move(x, y); await page.mouse.down(); }
      await frames(page);
      const moves = 30, start = await layouts();
      for (let i = 1; i <= moves; i++) {
        if (phone) await touch("touchMove", i); else await page.mouse.move(x - i, y);
        await page.evaluate(() => new Promise(requestAnimationFrame));
      }
      const perMove = (await layouts() - start) / moves;
      console.log(`drag-layouts ${phone ? "phone" : "desktop"}: ${perMove.toFixed(2)} layouts per move`);
      expect(perMove).toBeLessThan(phone ? 2.5 : 1.5);
      if (phone) await touch("touchEnd", 0); else await page.mouse.up();
      await frames(page);
      expect(errors).toEqual([]);
      await page.close();
    });
  }
});
