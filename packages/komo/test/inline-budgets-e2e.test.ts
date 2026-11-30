import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, expect, it } from "vitest";

// Inline budgets: a thread opens in under 100 ms, scrolling with pins stays near 60 fps,
// and nothing Palette draws shifts the host page's layout.
const chrome = [process.env.KOMO_E2E_CHROME, "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path): path is string => !!path && existsSync(path));
let directory: string, origin: string;
let server: Server, browser: Browser;

beforeAll(async () => {
  if (!chrome) return;
  directory = await mkdtemp(join(tmpdir(), "komo-inline-budgets-"));
  await build({
    stdin: { contents: `
      import { initPalette } from ${JSON.stringify(resolve("src/index.ts"))};
      import { captureAnchor } from ${JSON.stringify(resolve("src/anchors.ts"))};
      const user={id:'reviewer',name:'Example reviewer',verified:true};
      const key='palette:'+location.origin+':inline-budgets';
      localStorage.setItem(key,'fixture-session');
      localStorage.setItem(key+':user',JSON.stringify({token:'fixture-session',user}));
      const threads=[...document.querySelectorAll('article')].map((card,index)=>{
        const box=card.getBoundingClientRect(),point={x:box.left+24,y:box.top+24};
        return {id:'thread-'+index,page:'/',anchor:captureAnchor(card,point,point),resolved:false,resolvedBy:null,createdAt:1,updatedAt:1,tags:[],comments:[{id:'comment-'+index,author:user,body:'Synthetic review '+index,createdAt:1,editedAt:null,reactions:{}}]};
      });
      window.fetch=async(input)=>{
        const path=new URL(input instanceof URL?input.href:typeof input==='string'?input:input.url).pathname;
        return Response.json(path.endsWith('/me')?{user}:path.endsWith('/config')?{guests:true}:path.endsWith('/threads')?{threads}:{});
      };
      window.palette=initPalette({endpoint:location.origin,project:'inline-budgets',repo:'example/review',branch:'fixture',restoreOpen:false,pollInterval:60000});
    `, resolveDir: process.cwd(), loader: "ts" },
    outdir: directory, entryNames: "entry", bundle: true, splitting: true, format: "esm", platform: "browser", target: "es2022",
  });
  server = createServer(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    if (path === "/") {
      response.setHeader("content-type", "text/html");
      response.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font:15px system-ui}main{padding:80px 120px 1600px;display:grid;grid-template-columns:repeat(3,260px);gap:40px}article{height:160px;padding:20px;border:1px solid #bbb;border-radius:12px;background:#eee}@media(max-width:600px){main{padding:80px 20px 1600px;grid-template-columns:repeat(2,165px);gap:20px}}</style><main>${Array.from({ length: 9 }, (_, i) => `<article id="card-${i}">Review card ${i}</article>`).join("")}</main><script type="module" src="/entry.js"></script>`);
      return;
    }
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
  await new Promise((done) => server ? server.close(done) : done(undefined));
  if (directory) await rm(directory, { recursive: true, force: true });
});

const open = (page: Page) => page.evaluate(async () => {
  const root = document.body.lastElementChild!.shadowRoot!;
  const started = performance.now();
  root.querySelector<HTMLElement>('.pin[data-thread="thread-4"]')!.click();
  // Stop when the thread is on screen: the sheet inside the viewport on a phone, a visible card on desktop.
  const phone = innerWidth < 600;
  const visible = () => {
    const dialog = root.querySelector<HTMLElement>(".dialog:not(.account-dialog)");
    if (!dialog) return false;
    const rect = dialog.getBoundingClientRect();
    if (!rect.width || !rect.height || rect.bottom <= 0 || rect.right <= 0 || rect.left >= innerWidth) return false;
    return phone ? rect.top < innerHeight - 1 : rect.top < innerHeight && Number(getComputedStyle(dialog).opacity) > 0;
  };
  await new Promise((done) => { const check = () => visible() ? done(performance.now()) : requestAnimationFrame(check); check(); });
  // One more frame, so the time covers the paint that shows the thread.
  await new Promise(requestAnimationFrame);
  return performance.now() - started;
});

// From the click that places a pin until its composer is on screen, plus the
// gap between every frame over the 400 ms that cover the pin and composer motion.
async function place(page: Page, selector: string) {
  await page.evaluate(() => {
    (window as any).placed = new Promise<{ time: number; frames: number[] }>((done) => {
      window.addEventListener("pointerdown", () => {
        const started = performance.now(), root = document.body.lastElementChild!.shadowRoot!;
        let time = -1, last = started, seen = false;
        const frames: number[] = [];
        const check = (now = performance.now()) => {
          frames.push(now - last);
          last = now;
          const input = root.querySelector<HTMLElement>("textarea,[role=textbox]");
          const box = input?.getBoundingClientRect();
          // The textbox must be on screen, not just laid out somewhere off it.
          const onScreen = !!box && box.width > 0 && box.height > 0 && box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth && getComputedStyle(input!).visibility !== "hidden";
          // Stop the timer on the frame after it appears, so it includes the paint.
          if (time < 0 && onScreen) {
            if (seen) time = now - started;
            seen = true;
          }
          if (now - started < (time < 0 ? 3000 : 400)) requestAnimationFrame(check);
          else done({ time, frames });
        };
        requestAnimationFrame(check);
      }, { capture: true, once: true });
    });
  });
  const box = (await page.locator(selector).boundingBox())!;
  await page.mouse.click(box.x + box.width - 20, box.y + box.height - 20);
  return page.evaluate(() => (window as any).placed as Promise<{ time: number; frames: number[] }>);
}

const scroll = (page: Page) => page.evaluate(async () => {
  const root = document.body.lastElementChild!.shadowRoot!;
  const pin = root.querySelector<HTMLElement>('.pin[data-thread="thread-4"]')!;
  const card = document.querySelector("#card-4")!;
  const frames: number[] = [], drift: number[] = [], hidden: number[] = [];
  const offset = pin.getBoundingClientRect().top - card.getBoundingClientRect().top;
  let last = 0, ticking = true;
  const tick = (now: number) => {
    if (last) frames.push(now - last);
    last = now;
    if (ticking) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  for (let i = 0; i < 60; i++) {
    window.scrollBy(0, i < 30 ? 10 : -10);
    await new Promise(requestAnimationFrame);
    // Read after every frame callback has run, as the frame paints.
    await new Promise((done) => setTimeout(done));
    drift.push(Math.abs(pin.getBoundingClientRect().top - card.getBoundingClientRect().top - offset));
    if (Number(getComputedStyle(pin).opacity) < 1 || getComputedStyle(pin).visibility === "hidden") hidden.push(i);
  }
  ticking = false;
  frames.sort((a, b) => a - b);
  return { p95: frames[Math.floor(frames.length * 0.95)], drift: Math.max(...drift), hidden: hidden.length, rebuilt: !pin.isConnected };
});

// Local runs without Chrome skip; CI must fail rather than pass without measuring anything.
it.skipIf(!chrome && !process.env.CI)("opens fast, follows scroll at frame rate, and never shifts the host layout", { timeout: 90000 }, async () => {
  expect(chrome, "Chrome is required in CI (set KOMO_E2E_CHROME)").toBeTruthy();
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const phone = viewport.width < 600;
    const context = await browser.newContext({ viewport, hasTouch: phone, isMobile: phone });
    await context.addInitScript(() => {
      (window as any).shift = 0;
      (window as any).shifts = [];
      // Count every shift, including ones right after the scripted clicks and key presses.
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as any[]) {
          (window as any).shift += entry.value;
          (window as any).shifts.push({ value: entry.value, at: Math.round(entry.startTime), recentInput: entry.hadRecentInput, nodes: (entry.sources ?? []).map((source: any) => source.node?.nodeName) });
        }
      }).observe({ type: "layout-shift", buffered: true });
    });
    const page = await context.newPage();
    await page.goto(origin);
    await page.locator('.pin[data-thread="thread-4"]').waitFor();
    await page.waitForTimeout(300);

    const opens = [];
    for (let i = 0; i < 5; i++) {
      opens.push(await open(page));
      await page.keyboard.press("Escape");
      await page.waitForTimeout(250);
    }
    opens.sort((a, b) => a - b);
    // Median of five, so one slow frame on a shared CI runner doesn't decide it.
    expect(opens[2], `open at ${viewport.width}px`).toBeLessThan(100);

    await scroll(page); // warm-up: the first scroll after load pays Chrome's one-off compositor setup
    const pins = await scroll(page);
    const again = await scroll(page);
    expect(pins.hidden, "pins stay visible while scrolling").toBe(0);
    expect(pins.rebuilt, "pins are moved, not rebuilt, while scrolling").toBe(false);
    for (const run of [pins, again]) expect(run.drift, "pins stay on their element").toBeLessThan(1.5);
    // 20 ms rules out 40 fps; real runs measure about 16.7 ms.
    for (const run of [pins, again]) expect(run.p95, `scroll frame p95 at ${viewport.width}px`).toBeLessThan(20);

    await open(page);
    const openRun = await scroll(page);
    expect(openRun.p95, `scroll frame p95 with a thread open at ${viewport.width}px`).toBeLessThan(20);
    expect(openRun.drift, "pins stay on their element with a thread open").toBeLessThan(1.5);
    await page.waitForTimeout(300);
    if (phone) {
      // On a phone the open thread is an edge-to-edge sheet with the toolbar tucked away.
      const sheet = await page.evaluate(() => {
        const root = document.body.lastElementChild!.shadowRoot!;
        return { width: root.querySelector(".dialog:not(.account-dialog)")!.getBoundingClientRect().width, toolbar: getComputedStyle(root.querySelector(".toolbar")!).visibility };
      });
      expect(sheet).toEqual({ width: viewport.width, toolbar: "hidden" });
    }
    await page.keyboard.press("Escape");
    await page.waitForTimeout(250);

    // Placing a pin: comment mode, a click, and the composer is on screen.
    const placed = [];
    for (let i = 0; i < 5; i++) {
      if (await page.locator(".catch").isHidden()) await page.keyboard.press("c");
      await page.locator(".catch").waitFor({ timeout: 5000 });
      placed.push(await place(page, "#card-" + [2, 3, 4, 5, 6][i]));
      await page.keyboard.press("Escape");
      await page.waitForTimeout(250);
      if (await page.locator(".catch").isVisible()) await page.keyboard.press("Escape");
      await page.waitForTimeout(150);
    }
    expect(placed.map(run => run.time), `every placement shows its composer at ${viewport.width}px`).not.toContain(-1);
    const times = placed.map(run => run.time).sort((a, b) => a - b);
    // The first placement pays the compositor's one-time layer setup (GPU swap, not script),
    // so it is held to a looser cap (p95 under 33 ms, no worse than 30 fps); every later placement must hold 60 fps.
    const firstFrames = [...placed[0].frames].sort((a, b) => a - b);
    const first = firstFrames.at(-1)!;
    expect(firstFrames[Math.floor(firstFrames.length * 0.95)], `frame p95 while placing the first pin at ${viewport.width}px`).toBeLessThan(33);
    const frames = placed.slice(1).flatMap(run => run.frames).sort((a, b) => a - b);
    const placing = frames[Math.floor(frames.length * 0.95)];
    expect(times[2], `pin placement at ${viewport.width}px`).toBeLessThan(100);
    // Same bar as scrolling: 20 ms rules out 40 fps.
    expect(placing, `frame p95 while placing pins at ${viewport.width}px`).toBeLessThan(20);
    await page.waitForTimeout(300);
    const { shift, shifts } = await page.evaluate(() => ({ shift: (window as any).shift as number, shifts: (window as any).shifts as unknown[] }));
    console.log(`budgets ${viewport.width}px: open median ${opens[2].toFixed(1)}ms, scroll p95 ${pins.p95.toFixed(1)}/${again.p95.toFixed(1)}ms, open-thread p95 ${openRun.p95.toFixed(1)}ms drift ${openRun.drift.toFixed(2)}px, placement median ${times[2].toFixed(1)}ms, placement frame p95 ${placing.toFixed(1)}ms (longest ${frames.at(-1)!.toFixed(1)}ms, first placement longest ${first.toFixed(1)}ms), drift ${pins.drift.toFixed(2)}px, layout shift ${shift}`);
    expect(shift, `host layout shift at ${viewport.width}px: ${JSON.stringify(shifts)}`).toBe(0);
    await context.close();
  }
});
