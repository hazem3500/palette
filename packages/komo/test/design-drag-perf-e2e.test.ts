import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDesign } from "./design-e2e";

// Per-move cost of holding a spacing handle, at full speed and with a 4x slower CPU. It reports numbers; the ceilings are loose.
const chrome = [process.env.KOMO_E2E_CHROME, "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path): path is string => !!path && existsSync(path));
let directory: string, origin: string;
let server: Server, browser: Browser, playground = "";

beforeAll(async () => {
  if (!chrome) return;
  playground = (await readFile(resolve("playground/index.html"), "utf8")).replace("/fixture.js", "/entry.js");
  directory = await mkdtemp(join(tmpdir(), "komo-drag-perf-"));
  await build({
    stdin: { contents: `
      import { initPalette } from ${JSON.stringify(resolve("src/index.ts"))};
      window.fetch=async()=>Response.json({threads:[],guests:true});
      window.palette=initPalette({endpoint:location.origin,project:'drag-perf',repo:'example/review',branch:'fixture',restoreOpen:false,pollInterval:60000,design:{}});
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

const pick = (list: number[], at: number) => list[Math.min(list.length - 1, Math.floor(list.length * at))] ?? 0;

/** Holds the Bottom margin handle of #hero-title and drags it, measuring each move: handler, animation-frame work, forced layouts and long tasks. */
async function run(phone: boolean, slow: number) {
  const page = await browser.newPage(phone
    ? { viewport: { width: 390, height: 844 }, reducedMotion: "reduce", hasTouch: true, isMobile: true }
    : { viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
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
  await page.evaluate(() => scrollTo(0, 0));
  if (phone) await page.locator("#hero-title").tap(); else await page.locator("#hero-title").click();
  await page.locator(".design-inspector .design-inspector__controls").waitFor({ state: "attached" });
  await frames(page);
  const cdp = await page.context().newCDPSession(page);
  await page.evaluate((stacks) => {
    (window as any).__stacks = stacks;
    const w = window as any;
    w.__on = false; w.__handlers = []; w.__frames = new Map<number, number>(); w.__long = []; w.__reads = {} as Record<string, number>; w.__where = {} as Record<string, number>; const process_stacks = !!(window as any).__stacks;
    let began = 0;
    window.addEventListener("pointermove", () => { began = performance.now(); }, { capture: true });
    window.addEventListener("pointermove", () => { if (w.__on) w.__handlers.push(performance.now() - began); });
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback: FrameRequestCallback) => raf(stamp => {
      const t = performance.now(); callback(stamp);
      if (w.__on) w.__frames.set(stamp, (w.__frames.get(stamp) ?? 0) + performance.now() - t);
    });
    new PerformanceObserver(list => { if (w.__on) for (const e of list.getEntries()) w.__long.push(e.duration); }).observe({ type: "longtask", buffered: false });
    // Forced layout reads made from inside Palette during a move, by name.
    const count = (name: string) => { w.__reads[name] = (w.__reads[name] ?? 0) + 1; if (process_stacks) { const where = (new Error().stack ?? '').split('\n').slice(2, 5).map(l => l.replace(/^.*at /, '').replace(/http:\/\/[^/]+\//, '')).join(' < '); w.__where[name + ' ' + where] = (w.__where[name + ' ' + where] ?? 0) + 1; } };
    const wrap = (proto: any, key: string, kind: "method" | "get") => {
      const d = Object.getOwnPropertyDescriptor(proto, key); if (!d) return;
      if (kind === "method") { const f = d.value; proto[key] = function (this: any, ...a: any[]) { if (w.__on) count(key); return f.apply(this, a); }; }
      else Object.defineProperty(proto, key, { ...d, get() { if (w.__on) count(key); return d.get!.call(this); } });
    };
    wrap(Element.prototype, "getBoundingClientRect", "method"); wrap(Element.prototype, "getClientRects", "method"); wrap(Range.prototype, "getClientRects", "method");
    wrap(window, "getComputedStyle", "method"); wrap(Document.prototype, "elementsFromPoint", "method"); wrap(Document.prototype, "elementFromPoint", "method");
    for (const key of ["offsetWidth", "offsetHeight", "offsetTop", "offsetLeft", "clientWidth", "clientHeight", "scrollWidth", "scrollHeight"]) wrap(HTMLElement.prototype, key, "get");
  }, !!process.env.DRAG_STACKS);
  if (slow > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: slow });
  const handle = page.locator(".design-spacing__handle[data-kind=margin][data-side=bottom]");
  await handle.waitFor({ state: "attached" });
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  const touch = (type: string, dy: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: y + dy }] });
  if (phone) await touch("touchStart", 0); else { await page.mouse.move(x, y); await page.mouse.down(); }
  await frames(page);
  await page.evaluate(() => { (window as any).__on = true; });
  await cdp.send("Performance.enable");
  const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(m => [m.name, m.value])) as Record<string, number>;
  const events: any[] = [];
  if (process.env.DRAG_TRACE) {
    cdp.on("Tracing.dataCollected", (e: any) => events.push(...e.value));
    await cdp.send("Tracing.start", { categories: "devtools.timeline,disabled-by-default-devtools.timeline,cc,blink", transferMode: "ReportEvents" });
  }
  const m0 = await metrics();
  const moves = 40, walls: number[] = [];
  for (let i = 1; i <= moves; i++) {
    const dy = (i * 120) / moves, t = Date.now();
    if (phone) await touch("touchMove", dy); else await page.mouse.move(x, y + dy);
    await frames(page);
    walls.push(Date.now() - t);
  }
  const m1 = await metrics();
  if (process.env.DRAG_TRACE) {
    const done = new Promise(resolve => cdp.once("Tracing.tracingComplete", resolve));
    await cdp.send("Tracing.end"); await done;
    const totals = new Map<string, number>();
    for (const e of events) if (e.ph === "X" && e.dur) totals.set(`${e.name}`, (totals.get(`${e.name}`) ?? 0) + e.dur / 1000 / moves);
    console.log("trace", JSON.stringify([...totals].filter(([, v]) => v > 0.3).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, v]) => `${k} ${v.toFixed(1)}`)));
  }
  const cost = Object.fromEntries(["TaskDuration", "ScriptDuration", "LayoutDuration", "RecalcStyleDuration"].map(k => [k, +(((m1[k] - m0[k]) * 1000) / moves).toFixed(1)]));
  await page.evaluate(() => { (window as any).__on = false; });
  const w = await page.evaluate(() => { const w = window as any; return { handlers: w.__handlers as number[], frames: [...w.__frames.values()] as number[], long: w.__long as number[], reads: w.__reads as Record<string, number>, where: w.__where as Record<string, number> }; });
  if (process.env.DRAG_STACKS) console.log("stacks", JSON.stringify(Object.entries(w.where).map(([k, v]) => [k, v / moves]), null, 1));
  if (phone) await touch("touchEnd", 0); else await page.mouse.up();
  if (slow > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await frames(page);
  await page.close();
  const sort = (l: number[]) => [...l].sort((a, b) => a - b);
  const handlers = sort(w.handlers), fr = sort(w.frames), wall = sort(walls);
  const perMove = Object.fromEntries(Object.entries(w.reads).map(([k, v]) => [k, +(v / moves).toFixed(1)]));
  const row = { handlerMedian: +pick(handlers, 0.5).toFixed(1), frameMedian: +pick(fr, 0.5).toFixed(1), frameP95: +pick(fr, 0.95).toFixed(1), wallMedian: pick(wall, 0.5), wallP95: pick(wall, 0.95), cost, longTasks: w.long.length, longMax: Math.round(Math.max(0, ...w.long)), perMove };
  console.log(`drag-perf ${phone ? "phone" : "desktop"} ${slow}x ${JSON.stringify(row)}`);
  expect(errors).toEqual([]);
  return row;
}

describe.skipIf(!chrome)("Design mode held handle cost", () => {
  for (const phone of [false, true]) for (const slow of [1, 4]) {
    it(`measures a held spacing handle on ${phone ? "a phone" : "desktop"} at ${slow}x`, async () => {
      const row = await run(phone, slow);
      expect(row.frameMedian).toBeLessThan(100);
    });
  }
});
