import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDesign } from "./design-e2e.js";
import { frameZoom } from "./frame-e2e.js";

const chrome = [process.env.KOMO_E2E_CHROME, "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path): path is string => !!path && existsSync(path));
const shots = join(tmpdir(), "komo-spacing");
const phase = process.env.KOMO_SHOT_PHASE ?? "after";
let directory: string;
let server: Server;
let browser: Browser;
let origin: string;

const fixture = `<style>
body{margin:0;font:14px/1.4 system-ui;background:#f7f6f3;color:#1d1c1a}
body.dark{color-scheme:dark;background:#161616;color:#ecebe8}
main{padding:120px 80px 900px;box-sizing:border-box}
#a{position:relative;width:300px;height:120px;margin:24px 32px;padding:16px 20px;box-sizing:border-box;border:1px solid #cdc7bd;border-radius:12px;background:#fff}
.dark #a{background:#232323;border-color:#3d3d3d}
#b{width:240px;height:80px;margin:0 32px 0 400px;box-sizing:border-box;background:#e7e2d8;border-radius:8px}
.dark #b{background:#2c2c2c}
</style><main><div id="a">Selected card</div><div id="b"></div></main><script type="module" src="/entry.js"></script>`;

beforeAll(async () => {
  if (!chrome) return;
  await mkdir(shots, { recursive: true });
  directory = await mkdtemp(join(tmpdir(), "komo-spacing-"));
  await build({
    stdin: { contents: `
      import { initPalette } from ${JSON.stringify(resolve("src/index.ts"))};
      const user={id:'synthetic-reviewer',name:'Example reviewer',verified:true};
      const key='palette:'+location.origin+':spacing';
      localStorage.setItem(key,'synthetic-session');
      localStorage.setItem(key+':user',JSON.stringify({token:'synthetic-session',user}));
      window.fetch=async input=>{const path=new URL(input instanceof Request?input.url:String(input),location.origin).pathname;return Response.json(path.endsWith('/me')?{user}:path.endsWith('/config')?{guests:true,guestResolve:true}:path.endsWith('/threads')?{threads:[]}:{});};
      if(location.search.includes('dark'))document.body.classList.add('dark');
      const frame=location.search.includes('frame');
      if(!frame)document.body.append(document.createElement('aside'));
      window.palette=initPalette({endpoint:location.origin,project:'spacing',repo:'example/review',branch:'fixture',pageRoot:frame?document.querySelector('main'):undefined,sidebar:frame?'background':'edge',frame:{scale:location.search.includes('scaled')},design:{experimentalGeometry:false},restoreOpen:false,pollInterval:60000});
    `, resolveDir: process.cwd(), loader: "ts" },
    outdir: directory, entryNames: "entry", bundle: true, splitting: true, format: "esm", platform: "browser", target: "es2022",
  });
  server = createServer(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    if (path === "/") {
      response.setHeader("content-type", "text/html");
      response.end(fixture);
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
  browser = await chromium.launch({ executablePath: chrome, args: ["--no-sandbox"] });
});

afterAll(async () => {
  await browser?.close();
  server?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
});


async function open(mode = "", viewport = { width: 1280, height: 800 }) {
  const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  await page.goto(`${origin}/?${mode}`);
  await page.waitForFunction(() => !!(window as any).palette);
  await openDesign(page);
  await page.locator("#a").click({ position: { x: 150, y: 60 } });
  await page.locator(".design-inspector__target").waitFor();
  await page.locator(".design-spacing__handle[data-kind=padding][data-side=left]").waitFor({ state: "visible" });
  return page;
}
const handle = (page: Page, kind: string, side: string) => page.locator(`.design-spacing__handle[data-kind=${kind}][data-side=${side}]`);
const style = (page: Page, id: string, property: string) => page.evaluate(([id, property]) => getComputedStyle(document.getElementById(id)!).getPropertyValue(property), [id, property]);
async function drag(page: Page, kind: string, side: string, dx: number, dy: number, modifier?: string) {
  const box = (await handle(page, kind, side).boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  if (modifier) await page.keyboard.down(modifier);
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  await page.mouse.up();
  if (modifier) await page.keyboard.up(modifier);
}

describe.skipIf(!chrome)("on-canvas spacing handles and distance guides", () => {
  it("shows padding and margin bands, and a side's value only while its handle is hovered, without the geometry flag", async () => {
    const page = await open();
    expect(await page.locator(".design-geometry__frame").count()).toBe(0);
    const shown = () => page.locator(".design-spacing__label:not([data-kind=measure]):not([hidden])");
    await page.mouse.move(5, 5);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    expect(await shown().count()).toBe(0);
    for (const [kind, side, value] of [["padding", "left", "20px"], ["padding", "top", "16px"], ["margin", "left", "32px"], ["margin", "top", "24px"]]) {
      const box = (await handle(page, kind, side).boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await expect.poll(() => shown().allTextContents()).toEqual([value]);
      expect(await shown().getAttribute("data-side")).toBe(side);
    }
    // The handles are keyboard-focusable controls now, so the surface itself can't be hidden from assistive tech;
    // everything that only decorates (bands, lines, labels, links) still is.
    expect(await page.locator(".design-spacing").getAttribute("aria-hidden")).toBeNull();
    expect(await page.locator(".design-spacing > :not(.design-spacing__handle):not(.design-spacing__route):not([aria-hidden=true])").count()).toBe(0);
    expect(await page.locator(".design-spacing__handle[aria-hidden]").count()).toBe(0);
    await page.screenshot({ path: join(shots, "bands.png") });
    await page.close();
  });

  it("a padding drag sets that side live and is one undo step", async () => {
    const page = await open();
    await drag(page, "padding", "left", 12, 0);
    expect(await style(page, "a", "padding-left")).toBe("32px");
    expect(await style(page, "a", "padding-right")).toBe("20px");
    await page.keyboard.press("ControlOrMeta+z");
    expect(await style(page, "a", "padding-left")).toBe("20px");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    expect(await style(page, "a", "padding-left")).toBe("32px");
    await page.keyboard.press("ControlOrMeta+z");
    expect(await style(page, "a", "padding-left")).toBe("20px");
    await page.close();
  });

  it("Shift snaps to 4px and Alt sets both opposite sides in one undo step", async () => {
    const page = await open();
    await drag(page, "padding", "top", 5, 5, "Shift");
    expect(await style(page, "a", "padding-top")).toBe("20px");
    await drag(page, "padding", "right", -10, 0, "Alt");
    expect(await style(page, "a", "padding-right")).toBe("30px");
    expect(await style(page, "a", "padding-left")).toBe("30px");
    await page.keyboard.press("ControlOrMeta+z");
    expect(await style(page, "a", "padding-right")).toBe("20px");
    expect(await style(page, "a", "padding-left")).toBe("20px");
    expect(await style(page, "a", "padding-top")).toBe("20px");
    await page.close();
  });

  it("a margin drag grows the margin outward", async () => {
    const page = await open();
    await drag(page, "margin", "top", 0, -10);
    expect(await style(page, "a", "margin-top")).toBe("34px");
    await page.keyboard.press("ControlOrMeta+z");
    expect(await style(page, "a", "margin-top")).toBe("24px");
    await page.close();
  });

  it("Alt shows pixel distances to the hovered element", async () => {
    const page = await open();
    const b = (await page.locator("#b").boundingBox())!, a = (await page.locator("#a").boundingBox())!;
    await page.mouse.move(b.x + 20, b.y + 20);
    await page.keyboard.down("Alt");
    await page.mouse.move(b.x + 30, b.y + 30);
    const texts = () => page.locator(".design-spacing__label[data-kind=measure]:not([hidden])").allTextContents();
    await expect.poll(texts).toContain(String(Math.round(b.x - (a.x + a.width))));
    await expect.poll(texts).toContain(String(Math.round(b.y - (a.y + a.height))));
    await page.screenshot({ path: join(shots, "guides.png") });
    await page.keyboard.up("Alt");
    await page.close();
  });

  it("Alt with nothing hovered measures to the parent edges", async () => {
    const page = await open();
    await page.mouse.move(5, 5);
    await page.keyboard.down("Alt");
    await page.mouse.move(6, 6);
    const parent = (await page.locator("main").boundingBox())!, a = (await page.locator("#a").boundingBox())!;
    await expect.poll(() => page.locator(".design-spacing__label[data-kind=measure]:not([hidden])").allTextContents()).toContain(String(Math.round(a.x - parent.x)));
    await page.keyboard.up("Alt");
    await page.close();
  });

  it("follows scroll with under 1.5px drift and no layout shift", async () => {
    const page = await open();
    const band = page.locator(".design-spacing__band[data-kind=margin][data-side=left]");
    const gap = async () => page.evaluate(() => {
      const a = document.getElementById("a")!.getBoundingClientRect();
      const host = document.querySelector("palette-root, [data-palette]") as HTMLElement | null;
      return { top: a.top, left: a.left, host: host?.getBoundingClientRect().height ?? 0 };
    });
    const before = await gap();
    await page.mouse.wheel(0, 90);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const after = await gap();
    expect(before.top - after.top).toBeGreaterThan(80);
    const target = await page.evaluate(() => document.getElementById("a")!.getBoundingClientRect().top);
    const drawn = (await band.boundingBox())!;
    expect(Math.abs(drawn.y - target)).toBeLessThan(1.5);
    await page.close();
  });

  it("touch handles have 28px hit areas around a small pill, and a tap draws no measuring guides or values", async () => {
    const page = await browser.newPage({ viewport: { width: 800, height: 800 }, hasTouch: true, isMobile: false, reducedMotion: "reduce" });
    await page.goto(`${origin}/?`);
    await page.waitForFunction(() => !!(window as any).palette);
    await openDesign(page);
    await page.locator("#a").tap({ position: { x: 150, y: 60 } });
    await handle(page, "margin", "left").waitFor({ state: "visible" });
    const box = (await handle(page, "margin", "left").boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(28);
    const pill = await handle(page, "margin", "left").evaluate(node => { const after = getComputedStyle(node, "::after"); return [parseFloat(after.width), parseFloat(after.height)]; });
    expect(Math.max(...pill)).toBeLessThanOrEqual(18);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    expect(await page.locator(".design-spacing__label:not([hidden])").count()).toBe(0);
    await page.close();
  });

  it("shows one value at a time, whole, on screen, outside the outline and off the handle pills, with pills off the content, also mid-drag", async () => {
    const page = await open();
    const clashes = () => page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-spacing"))!.shadowRoot!;
      const shown = (selector: string) => [...root.querySelectorAll<HTMLElement>(selector)].filter(node => !node.hidden && getComputedStyle(node).display !== "none");
      const pills = shown(".design-spacing__handle").map(node => {
        const box = node.getBoundingClientRect(), across = /top|bottom/.test(node.dataset.side!);
        const [w, h] = across ? [18, 5] : [5, 18], x = box.left + box.width / 2, y = box.top + box.height / 2;
        return { left: x - w / 2 - 1.5, right: x + w / 2 + 1.5, top: y - h / 2 - 1.5, bottom: y + h / 2 + 1.5 };
      });
      const labels = shown(".design-spacing__label:not([data-kind=measure])");
      const card = document.getElementById("a")!, outline = card.getBoundingClientRect(), css = getComputedStyle(card);
      const content = { left: outline.left + 1 + parseFloat(css.paddingLeft), right: outline.right - 1 - parseFloat(css.paddingRight), top: outline.top + 1 + parseFloat(css.paddingTop), bottom: outline.bottom - 1 - parseFloat(css.paddingBottom) };
      const meets = (a: { left: number; right: number; top: number; bottom: number }, b: typeof a) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      return {
        count: labels.length,
        bad: [...labels.flatMap(node => {
          const box = node.getBoundingClientRect();
          const off = box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight;
          const hit = pills.some(p => meets(box, p)) || meets(box, outline);
          return off || hit ? [`${node.dataset.kind}-${node.dataset.side}`] : [];
        }), ...pills.filter(p => meets(p, content)).map(() => "pill on content")],
      };
    });
    await page.mouse.move(5, 5);
    expect(await clashes()).toEqual({ count: 0, bad: [] });
    for (const kind of ["padding", "margin"]) for (const side of ["top", "right", "bottom", "left"]) {
      const box = (await handle(page, kind, side).boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await expect.poll(clashes).toEqual({ count: 1, bad: [] });
    }
    const box = (await handle(page, "padding", "top").boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    // Downward grows the top padding, so its pill keeps a band to sit in.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 20, { steps: 4 });
    expect(await clashes()).toEqual({ count: 1, bad: [] });
    await page.mouse.up();
    await page.close();
  });

  it("shows each padding edge live in the inspector while one side drags off a linked value", async () => {
    const page = await open();
    await page.locator("#b").click({ position: { x: 120, y: 40 } });
    await expect.poll(async () => (await handle(page, "padding", "left").boundingBox())?.x).toBeGreaterThan(400);
    await expect.poll(() => page.locator(".design-inspector .design-box__body").first().getAttribute("data-linked")).toBe("true");
    const box = (await handle(page, "padding", "left").boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2, { steps: 4 });
    const edge = (side: string) => page.locator(`.design-inspector [data-field-property=padding-${side}] input[data-property]`).inputValue();
    const live = () => page.locator("#b").evaluate(node => String(parseFloat(getComputedStyle(node).paddingLeft)));
    await expect.poll(async () => `${await edge("left")}/${await live()}`).toMatch(/^([1-9]\d*)\/\1$/);
    expect(await edge("right")).toBe("0");
    await page.mouse.up();
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => page.locator(".design-inspector .design-box__body").first().getAttribute("data-linked")).toBe("true");
    await page.close();
  });

  it("draws parent distances only while Alt is held, and never for a pen", async () => {
    const page = await open();
    // Over the selection itself there is no other element to measure, so only Alt brings in the parent.
    const b = (await page.locator("#a").boundingBox())!;
    const guides = () => page.locator(".design-spacing__label[data-kind=measure]:not([hidden])").count();
    for (const [i, [type, altKey]] of ([["mouse", false], ["pen", true], ["mouse", true]] as const).entries()) {
      await page.evaluate(([x, y, pointerType, altKey]) => document.getElementById("a")!.dispatchEvent(new PointerEvent("pointermove", { clientX: x, clientY: y, pointerType, altKey, bubbles: true, composed: true })), [b.x + 20 + i, b.y + 20, type, altKey] as const);
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      if (type === "mouse" && altKey) await expect.poll(guides).toBeGreaterThan(0);
      else expect(await guides()).toBe(0);
    }
    await page.close();
  });

  it("keeps the side margin handles on a phone screen, 8px in from its edges", async () => {
    const page = await open("", { width: 390, height: 844 });
    for (const side of ["left", "right"]) {
      const box = (await handle(page, "margin", side).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(8);
      expect(box.x + box.width).toBeLessThanOrEqual(390 - 8);
    }
    await page.close();
  });

  it("is readable in dark", async () => {
    const page = await open("dark");
    await page.screenshot({ path: join(shots, "dark.png") });
    await page.close();
  });
});
