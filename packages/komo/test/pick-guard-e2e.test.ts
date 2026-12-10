import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Frame, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const chrome = [process.env.KOMO_E2E_CHROME, "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path): path is string => !!path && existsSync(path));
let directory: string, origin: string;
let server: Server, browser: Browser;

// A task row with a timer button that acts on press, on click and on keys, the way app buttons do:
// its own listeners, a React-style root listener and a document capture listener.
const app = `<!doctype html><html><head><style>body{margin:0;font:14px system-ui}main{padding:40px}
.row{display:flex;align-items:center;gap:16px;padding:12px;border:1px solid #cbd5e1;border-radius:8px;width:420px}
#timer{padding:10px 16px;font:inherit}</style></head>
<body><main id="root"><div class="row"><span>Write report</span><button id="timer">Start timer</button><input id="note" aria-label="Note"></div></main>
<script type="module" src="/entry.js"></script></body></html>`;

beforeAll(async () => {
  if (!chrome) return;
  directory = await mkdtemp(join(tmpdir(), "komo-pick-guard-"));
  await build({
    stdin: { contents: `
      import {initPalette} from ${JSON.stringify(resolve("src/index.ts"))};
      const timer=document.getElementById('timer'),root=document.getElementById('root');
      const qa=window.qa={events:[],running:false};
      const types=['pointerdown','pointerup','mousedown','mouseup','click','auxclick','dblclick','contextmenu','touchstart','touchend','keydown','keyup','focus'];
      for(const type of types)timer.addEventListener(type,()=>qa.events.push('button:'+type));
      // React delegates its handlers to the root container.
      for(const type of types)root.addEventListener(type,event=>{if(event.target===timer)qa.events.push('root:'+type);},type==='focus');
      for(const type of ['pointerdown','mousedown','click'])document.addEventListener(type,event=>{if(event.target===timer)qa.events.push('document:'+type);},true);
      timer.addEventListener('click',()=>{qa.running=!qa.running;timer.textContent=qa.running?'Stop timer':'Start timer';});
      window.fetch=async()=>Response.json({threads:[],guests:true});
      const params=new URLSearchParams(location.search);
      window.palette=initPalette({endpoint:location.origin,project:'pick-guard',repo:'example/review',branch:'fixture',pageRoot:root,sidebar:'background',restoreOpen:false,pollInterval:60000,
        ...(params.has('frame')?{frame:{mode:'iframe'}}:{})});
    `, resolveDir: process.cwd(), loader: "ts" },
    outdir: directory, entryNames: "entry", bundle: true, splitting: true, format: "esm", platform: "browser", target: "es2022",
  });
  server = createServer(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    if (!path.endsWith(".js")) {
      response.setHeader("content-type", "text/html");
      return response.end(app);
    }
    try {
      const file = resolve(directory, `.${path}`);
      if (!file.startsWith(directory + "/")) throw new Error("outside fixture");
      response.setHeader("content-type", "text/javascript");
      response.end(await readFile(file));
    } catch { response.statusCode = 404; response.end(); }
  }).listen(0);
  origin = `http://localhost:${(server.address() as { port: number }).port}`;
  browser = await chromium.launch({ executablePath: chrome, args: ["--no-sandbox"] });
});

afterAll(async () => {
  await browser?.close();
  server?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
});

/** The document the app runs in: the page itself, or Frame's viewport iframe. */
async function openApp(page: Page, framed: boolean): Promise<Page | Frame> {
  page.setDefaultTimeout(6000);
  await page.goto(`${origin}/${framed ? "?frame" : ""}`);
  await page.waitForFunction(() => !!(window as any).palette);
  if (!framed) return page;
  await page.keyboard.press("l");
  await page.waitForFunction(() => {
    const root = [...document.body.children].find((node) => node.shadowRoot)?.shadowRoot;
    const frame = root?.querySelector<HTMLIFrameElement>("iframe[data-palette-viewport]");
    return !!frame?.contentDocument?.getElementById("timer") && !root!.querySelector(".frame-stage[data-loading]");
  });
  return page.frames().find((item) => item.name() === "komo-viewport")!;
}

/** The timer's centre in page coordinates, through Frame's scale when it's framed. */
async function timerCenter(page: Page, doc: Page | Frame) {
  const box = await doc.evaluate(() => {
    const rect = document.getElementById("timer")!.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  });
  if (doc === page) return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const frame = await page.evaluate(() => {
    const iframe = [...document.body.children].find((node) => node.shadowRoot)!.shadowRoot!.querySelector<HTMLIFrameElement>("iframe[data-palette-viewport]")!;
    const rect = iframe.getBoundingClientRect();
    return { x: rect.x, y: rect.y, scale: rect.width / iframe.offsetWidth };
  });
  return { x: frame.x + (box.x + box.width / 2) * frame.scale, y: frame.y + (box.y + box.height / 2) * frame.scale };
}

const state = (doc: Page | Frame) => doc.evaluate(() => {
  const qa = (window as any).qa;
  return { events: [...qa.events] as string[], running: qa.running as boolean, focused: document.activeElement?.id ?? "" };
});
const reset = (doc: Page | Frame) => doc.evaluate(() => { (window as any).qa.events.length = 0; });

describe.skipIf(!chrome).each([false, true])("Picking an element in comment mode (framed=%s)", (framed) => {
  it("never presses, clicks or focuses the page element, and the page works again once the mode is off", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const doc = await openApp(page, framed);
    const point = await timerCenter(page, doc);

    await page.keyboard.press("c");
    await page.mouse.move(point.x, point.y);
    await page.waitForTimeout(100);
    await page.mouse.click(point.x, point.y);
    await page.locator(".new-comment-composer textarea").waitFor();
    // Let any late click or focus land before checking.
    await page.waitForTimeout(150);
    expect(await state(doc)).toEqual({ events: [], running: false, focused: "" });

    // A drag that marks an area over the button doesn't press it either.
    await page.keyboard.press("Escape");
    await expect.poll(() => page.locator(".new-comment-composer").count()).toBe(0);
    await page.keyboard.press("c");
    await page.mouse.move(point.x - 30, point.y - 20);
    await page.mouse.down();
    await page.mouse.move(point.x + 30, point.y + 20, { steps: 4 });
    await page.mouse.up();
    await page.locator(".new-comment-composer textarea").waitFor();
    await page.waitForTimeout(150);
    expect(await state(doc)).toEqual({ events: [], running: false, focused: "" });
    await page.keyboard.press("Escape");
    await expect.poll(() => page.locator(".new-comment-composer").count()).toBe(0);

    // Off again: the same click starts the timer.
    await page.mouse.click(point.x, point.y);
    await page.waitForTimeout(100);
    const after = await state(doc);
    expect(after.running).toBe(true);
    expect(after.events).toEqual(expect.arrayContaining(["button:pointerdown", "root:pointerdown", "button:mousedown", "button:click", "root:click", "document:click"]));
    await context.close();
  });

  it("never activates a focused page button with Enter or Space while picking, and does again once the mode is off", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const doc = await openApp(page, framed);
    await doc.evaluate(() => document.getElementById("timer")!.focus());
    await reset(doc);

    await page.keyboard.press("c");
    await page.waitForFunction(() => !([...document.body.children].find((node) => node.shadowRoot)!.shadowRoot!.querySelector<HTMLElement>(".catch")!.hidden));
    await reset(doc);
    for (const key of ["Enter", " "]) await page.keyboard.press(key);
    await page.waitForTimeout(100);
    expect(await state(doc)).toMatchObject({ events: [], running: false });

    // Typing in a page field while picking still types.
    await doc.focus("#note");
    await page.keyboard.type("a b");
    expect(await doc.evaluate(() => (document.getElementById("note") as HTMLInputElement).value)).toBe("a b");

    await page.keyboard.press("Escape");
    await page.waitForFunction(() => [...document.body.children].find((node) => node.shadowRoot)!.shadowRoot!.querySelector<HTMLElement>(".catch")!.hidden);
    await doc.evaluate(() => document.getElementById("timer")!.focus());
    await reset(doc);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(100);
    const after = await state(doc);
    expect(after.running).toBe(true);
    expect(after.events).toEqual(expect.arrayContaining(["button:keydown", "button:click", "root:click"]));
    await context.close();
  });

  it("never taps the page element with touch while picking", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
    const page = await context.newPage();
    const doc = await openApp(page, framed);
    const point = await timerCenter(page, doc);
    await page.keyboard.press("c");
    await page.touchscreen.tap(point.x, point.y);
    await page.locator(".new-comment-composer textarea").waitFor();
    await page.waitForTimeout(150);
    expect(await state(doc)).toEqual({ events: [], running: false, focused: "" });
    await context.close();
  });
});
