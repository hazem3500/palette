import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expandSheet, openDesign } from "./design-e2e";

// On a phone every Design mode handle and panel button is a 44px tap area, and no two canvas handles share one.
const chrome = [process.env.KOMO_E2E_CHROME, "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path): path is string => !!path && existsSync(path));
let directory: string, origin: string;
let server: Server, browser: Browser, playground = "";

const html = `<html><meta name="viewport" content="width=device-width,initial-scale=1"><style>
body{margin:0;background:#fafafa;color:#131213;font:16px system-ui,sans-serif}
main{box-sizing:border-box;min-height:1600px;padding:120px 40px}
.box{box-sizing:border-box;margin:40px 24px 40px 32px;padding:12px;background:#e8e8e8}
#big{width:240px;height:120px;padding:16px}#s40{width:120px;height:40px}#s36{width:120px;height:36px}
.abs{display:none;position:absolute;box-sizing:border-box;background:#e8e8e8;margin:0}
body.edges main>:not(.abs){display:none}body.edges .abs{display:block}#chip{display:none}body.edges #chip{display:inline-block}
#edgeL{left:24px;top:200px;width:160px;height:160px;padding:16px}#edgeR{left:206px;top:200px;width:160px;height:160px;padding:16px}
#edgeT{left:120px;top:8px;width:160px;height:160px;padding:16px}#gutter{left:16px;top:520px;width:358px;height:100px;padding:16px}#chip{left:150px;top:450px;width:60px;height:24px;padding:4px}
#grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}#row{display:flex;gap:8px}#row>span{padding:8px;background:#e8e8e8}
</style><main><article id="big" class="box">Big</article><div id="s40" class="box"></div><div id="s36" class="box"></div>
<div id="edgeL" class="abs">L</div><div id="edgeR" class="abs">R</div><div id="edgeT" class="abs">T</div><div id="gutter" class="abs">G</div><span id="chip" class="abs">chip</span>
<div id="grid"><div id="cell" class="box">Cell</div><div class="box">B</div></div><div id="outer" class="box" style="width:260px">A <span id="inner">inline text</span> here</div></main><script type="module" src="/entry.js"></script></html>`;

beforeAll(async () => {
  if (!chrome) return;
  playground = (await readFile(resolve("playground/index.html"), "utf8")).replace("/fixture.js", "/entry.js");
  directory = await mkdtemp(join(tmpdir(), "komo-phone-targets-"));
  await build({
    stdin: { contents: `
      import { initPalette } from ${JSON.stringify(resolve("src/index.ts"))};
      window.fetch=async()=>Response.json({threads:[],guests:true});
      window.palette=initPalette({endpoint:location.origin,project:'phone-targets',repo:'example/review',branch:'fixture',restoreOpen:false,pollInterval:60000,design:{}});
    `, resolveDir: process.cwd(), loader: "ts" },
    outdir: directory, entryNames: "entry", bundle: true, splitting: true, format: "esm", platform: "browser", target: "es2022",
  });
  server = createServer(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    if (path === "/") { response.setHeader("content-type", "text/html"); response.end(html); return; }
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

async function phone() {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce", hasTouch: true, isMobile: true });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(`${error.message}\n${error.stack}`));
  await page.goto(`${origin}/`);
  await page.waitForFunction(() => !!(window as any).palette);
  await openDesign(page);
  return { page, errors };
}

const select = async (page: Page, selector: string) => {
  await page.evaluate(() => scrollTo(0, 0));
  await page.locator(selector).tap();
  await page.locator(".design-inspector .design-inspector__controls").waitFor({ state: "attached" });
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
};

/** Each match's tappable width and height: how far a press from its centre still lands on it, probed across and down. */
const reach = (page: Page, selectors: string[]) => page.evaluate(selectors => {
  const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
  return selectors.flatMap(selector => [...root.querySelectorAll<HTMLElement>(selector)].filter(node => node.getClientRects().length).map(node => {
    node.scrollIntoView({ block: "center" });
    const box = node.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
    const on = (dx: number, dy: number) => { const top = root.elementFromPoint(x + dx, y + dy); return !!top && node.contains(top); };
    const run = (dx: number, dy: number) => { let n = 0; while (n < 60 && on(dx * (n + 1), dy * (n + 1))) n++; return n; };
    const name = `${selector} ${node.dataset.kind ?? ""}${node.dataset.side ?? node.dataset.handle ?? node.textContent ?? ""}`;
    return on(0, 0) ? [name, run(-1, 0) + run(1, 0) + 1, run(0, -1) + run(0, 1) + 1] as const : [name, 0, 0] as const;
  }));
}, selectors);

/** Pairs of visible margin or padding handles whose 44px areas share any pixels. */
const crossings = (page: Page) => page.evaluate(() => {
  const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
  const items = [...root.querySelectorAll<HTMLElement>(".design-spacing__handle")].filter(node => node.getClientRects().length)
    .map(node => ({ name: `${node.dataset.kind}-${node.dataset.side}`, box: node.getBoundingClientRect() }));
  const out: string[] = [];
  for (const [i, a] of items.entries()) for (const b of items.slice(i + 1)) {
    if (a.box.left < b.box.right - 0.5 && b.box.left < a.box.right - 0.5 && a.box.top < b.box.bottom - 0.5 && b.box.top < a.box.bottom - 0.5) out.push(`${a.name}~${b.name}`);
  }
  return out;
});

/** Every spacing handle and corner or edge resize zone: whether it is on screen, and which pixels of its area another handle takes. */
const stolen = (page: Page, min = 44) => page.evaluate(min => {
  const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
  const isHandle = (node: Element | null) => !!node?.closest(".design-spacing__handle, .design-geometry__handle");
  const nodes = [...root.querySelectorAll<HTMLElement>(".design-spacing__handle, .design-geometry__handle")].filter(node => node.getClientRects().length && !/\b(n|s|e|w)\b/.test(node.dataset.handle ?? ""));
  const out: string[] = [], seen: string[] = [];
  for (const node of nodes) {
    const name = node.className.includes("spacing") ? `${node.dataset.kind}-${node.dataset.side}` : `resize-${node.dataset.handle}`, box = node.getBoundingClientRect();
    if (node.className.includes("spacing")) {
      seen.push(name);
      if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight || Math.round(box.width) < min || Math.round(box.height) < min) out.push(`${name} off screen or under ${min}px`);
    } else if (node.dataset.handle!.length === 2 && (Math.min(box.right, innerWidth) - Math.max(box.left, 0) < min || Math.min(box.bottom, innerHeight) - Math.max(box.top, 0) < min)) out.push(`${name} has under ${min}px on screen`);
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
      const x = box.left + 1 + (box.width - 2) * i / 4, y = box.top + 1 + (box.height - 2) * j / 4;
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
      const top = root.elementFromPoint(x, y);
      if (top && isHandle(top) && !node.contains(top)) out.push(`${name} lost ${Math.round(x)},${Math.round(y)} to ${(top.closest("[data-kind]") as HTMLElement | null)?.dataset.kind ?? "resize"}`);
    }
  }
  // The drawn pills of two spacing handles must sit clear of each other, or they read as one control.
  const pills = nodes.filter(node => node.className.includes("spacing")).map(node => {
    const box = node.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
    const [w, h] = node.hasAttribute("data-all") ? [14, 14] : node.dataset.side === "top" || node.dataset.side === "bottom" ? [18, 5] : [5, 18];
    return { name: `${node.dataset.kind}-${node.dataset.side}`, l: x - w / 2, r: x + w / 2, t: y - h / 2, b: y + h / 2 };
  });
  for (const [i, a] of pills.entries()) for (const b of pills.slice(i + 1)) {
    if (Math.max(a.l - b.r, b.l - a.r, a.t - b.b, b.t - a.b) < 16) out.push(`${a.name} and ${b.name} pills closer than 16px`);
  }
  return { out: [...new Set(out)], seen, far: pills.map(pill => pill.name) };
}, min);

describe.skipIf(!chrome)("phone touch targets in Design mode", () => {
  it("keeps every handle's 44px area its own near the screen edges and on a small inline element", async () => {
    for (const id of ["#edgeL", "#edgeR", "#edgeT", "#gutter", "#chip"]) {
      const { page, errors } = await phone();
      await page.evaluate(() => document.body.classList.add("edges"));
      await select(page, id);
      const { out, seen } = await stolen(page);
      // The 24px chip is too small to keep its handles apart: its margin handles stay level with it and may overlap what is next to them.
      expect(id === "#chip" ? out.filter(line => !/lost|closer/.test(line)) : out, id).toEqual([]);
      // A margin handle with no clear spot is hidden, so there may be fewer than four.
      expect(seen.filter(name => name.startsWith("margin")).length, id).toBeLessThanOrEqual(4);
      if (id !== "#chip") expect(seen.filter(name => name.startsWith("padding")).length, id).toBeGreaterThanOrEqual(1);
      expect(errors).toEqual([]);
      await page.close();
    }
  });

  it("keeps each margin handle's own area on a mouse, clear of the edge resize strips", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    await page.goto(`${origin}/`);
    await page.waitForFunction(() => !!(window as any).palette);
    await openDesign(page);
    await page.locator("#big").click();
    await page.locator(".design-inspector .design-inspector__controls").waitFor({ state: "attached" });
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const { out, seen } = await stolen(page, 8);
    expect(seen.filter(name => name.startsWith("margin")).length).toBe(4);
    expect(out.filter(line => line.startsWith("margin") && line.includes("lost"))).toEqual([]);
    await page.close();
  });

  it("hands a bare 24px box's padding to the Padding chip when the combined handle has no clear 44px spot", async () => {
    const { page, errors } = await phone();
    await page.evaluate(() => document.body.classList.add("edges"));
    await page.evaluate(() => { document.querySelector("#chip")!.textContent = ""; });
    await select(page, "#chip");
    const state = await page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      const all = root.querySelector<HTMLElement>(".design-spacing__handle[data-all]");
      const chip = root.querySelector<HTMLElement>('.design-spacing__route[data-kind="padding"]');
      return { handle: !!all && all.getClientRects().length > 0, chip: !!chip && chip.getClientRects().length > 0, height: chip?.getBoundingClientRect().height ?? 0 };
    });
    expect(state.handle).toBe(false);
    expect(state.chip).toBe(true);
    expect(state.height).toBeGreaterThanOrEqual(44);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps every margin and padding handle a 44px tap area that no other handle covers", async () => {
    for (const id of ["#big", "#s40", "#s36"]) {
      const { page, errors } = await phone();
      await select(page, id);
      const spacing = await reach(page, [".design-spacing__handle"]);
      expect(spacing.filter(([name]) => name.includes("margin")).length, id).toBe(4);
      // A box under 60px tall keeps its margin handles level with it, so their areas may overlap each other; every one still holds a 22px core.
      const least = id === "#big" ? 44 : 22;
      expect(spacing.filter(([, width, height]) => Math.min(width, height) < least), id).toEqual([]);
      if (id === "#big") expect(await crossings(page), id).toEqual([]);
      expect(errors).toEqual([]);
      await page.close();
    }
  });

  it("gives the selection's corner resize handles a 44px hit area around the 7px dots", async () => {
    for (const id of ["#big", "#s40", "#s36"]) {
      const { page, errors } = await phone();
      await select(page, id);
      const corners = await reach(page, [".design-geometry__handle:is([data-handle=nw],[data-handle=ne],[data-handle=sw],[data-handle=se])"]);
      expect(corners.length, id).toBe(4);
      // On a box under 60px tall the margin handles sit over a corner's lower edge and win those pixels.
      expect(corners.filter(([, width, height]) => Math.min(width, height) < (id === "#big" ? 44 : 22)), id).toEqual([]);
      const dot = await page.evaluate(() => {
        const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
        const style = getComputedStyle(root.querySelector(".design-geometry__handle[data-handle=se]")!, "::before");
        return [style.width, style.height];
      });
      expect(dot, id).toEqual(["7px", "7px"]);
      expect(errors).toEqual([]);
      await page.close();
    }
  });

  it("gives Snap to grid tracks, Select movable parent and Comment a 44px tap area", async () => {
    const { page, errors } = await phone();
    await select(page, "#cell");
    await expandSheet(page);
    await page.locator(".design-geometry-note button").first().waitFor({ state: "attached" });
    const buttons = await reach(page, [".design-geometry-note button", ".design-inspector__actions button:last-child"]);
    const names = buttons.map(([name]) => name);
    expect(names.some(name => name.includes("Snap to grid tracks"))).toBe(true);
    expect(names.some(name => name.includes("Comment"))).toBe(true);
    await page.close();
    const second = await phone();
    await select(second.page, "#inner");
    await expandSheet(second.page);
    const parent = await reach(second.page, [".design-geometry-note button"]);
    expect(parent.some(([name]) => name.includes("Select parent"))).toBe(true);
    expect([...buttons, ...parent].filter(([, width, height]) => Math.min(width, height) < 44)).toEqual([]);
    expect([...errors, ...second.errors]).toEqual([]);
    await second.page.close();
  });

  it("keeps the headline's margin handles tappable and off its text, and drops its padding handle", async () => {
    const { page, errors } = await phone();
    await page.goto(`${origin}/playground`);
    await page.waitForFunction(() => !!(window as any).palette);
    await openDesign(page);
    await select(page, "#hero-title");
    const handles = await page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      return [...root.querySelectorAll<HTMLElement>(".design-spacing__handle")].filter(node => node.getClientRects().length).map(node => {
        const box = node.getBoundingClientRect();
        const top = root.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return { name: `${node.dataset.kind}-${node.dataset.side}`, own: !!top && node.contains(top), onScreen: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight };
      });
    });
    expect(handles.filter(handle => handle.name.startsWith("margin")).length).toBeLessThanOrEqual(4);
    expect(handles.some(handle => handle.name.startsWith("padding"))).toBe(false);
    expect(handles.filter(handle => !handle.own || !handle.onScreen)).toEqual([]);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps 44px spacing targets after a mouse click on a device whose primary pointer is coarse", async () => {
    const { page, errors } = await phone();
    const box = await page.locator("#big").boundingBox();
    await page.mouse.move(box!.x + 20, box!.y + 20);
    await page.mouse.click(box!.x + 20, box!.y + 20);
    await page.locator(".design-inspector .design-inspector__controls").waitFor({ state: "attached" });
    await page.mouse.move(box!.x + 60, box!.y + 40);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const spacing = await reach(page, [".design-spacing__handle"]);
    expect(spacing.filter(([name]) => name.includes("margin")).length).toBe(4);
    expect(spacing.filter(([, width, height]) => Math.min(width, height) < 44)).toEqual([]);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("moves a comment pin clear of a corner's whole hit area, and keeps it on screen at the left edge", async () => {
    for (const [id, corner] of [["#big", "nw"], ["#big", "se"], ["#edgeL", "nw"], ["#edgeL", "sw"]] as const) {
      const { page, errors } = await phone();
      if (id.startsWith("#edge")) await page.evaluate(() => document.body.classList.add("edges"));
      await select(page, id);
      // Rendering clears stand-in pins, so each read puts it back, centred on the corner's hit area.
      const read = () => page.evaluate((corner) => {
        const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
        const hit = root.querySelector<HTMLElement>(`.design-geometry__handle[data-handle="${corner}"]`)!.getBoundingClientRect();
        let pin = root.querySelector<HTMLElement>(".test-pin");
        if (!pin) {
          pin = document.createElement("button");
          pin.className = "pin test-pin";
          Object.assign(pin.style, { left: `${hit.left + hit.width / 2 - 12}px`, top: `${hit.top + hit.height / 2 - 12}px`, width: "24px", height: "24px" });
          root.querySelector(".pins")!.append(pin);
        }
        const box = pin.getBoundingClientRect();
        return { box: box.toJSON(), hit: hit.toJSON(), width: innerWidth, height: innerHeight };
      }, corner);
      await read();
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      await expect.poll(async () => {
        const { box, hit } = await read();
        return box.left < hit.right - 0.5 && hit.left < box.right - 0.5 && box.top < hit.bottom - 0.5 && hit.top < box.bottom - 0.5;
      }, `${id} ${corner}`).toBe(false);
      const { box, width, height } = await read();
      expect(box.left, `${id} ${corner} left`).toBeGreaterThanOrEqual(0);
      expect(box.top, `${id} ${corner} top`).toBeGreaterThanOrEqual(0);
      expect(box.right, `${id} ${corner} right`).toBeLessThanOrEqual(width);
      expect(box.bottom, `${id} ${corner} bottom`).toBeLessThanOrEqual(height);
      expect(errors).toEqual([]);
      await page.close();
    }
  });

  /** Opens the playground at 100% on a phone and taps `selector`. */
  const playgroundSelect = async (selector: string) => {
    const { page, errors } = await phone();
    await page.goto(`${origin}/playground`);
    await page.waitForFunction(() => !!(window as any).palette);
    await openDesign(page);
    await page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      [...root.querySelectorAll<HTMLElement>("button")].find(button => button.textContent === "Use 100%")?.click();
    });
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await select(page, selector);
    return { page, errors };
  };

  it("keeps every handle beside its own side on short buttons and small pills, hittable and none dropped", async () => {
    for (const selector of ["#cta", ".pill.warn", "#kpi-customers"]) {
      const { page, errors } = await playgroundSelect(selector);
      const result = await page.evaluate(selector => {
        const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
        const el = document.querySelector(selector)!.getBoundingClientRect();
        return [...root.querySelectorAll<HTMLElement>(".design-spacing__handle")].filter(node => node.getClientRects().length).map(node => {
          const box = node.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
          const top = root.elementFromPoint(x, y);
          const gap = Math.hypot(Math.max(el.left - x, 0, x - el.right), Math.max(el.top - y, 0, y - el.bottom));
          const inside = x >= el.left - 0.5 && x <= el.right + 0.5 && y >= el.top - 0.5 && y <= el.bottom + 0.5;
          const across = node.dataset.side === "top" || node.dataset.side === "bottom";
          // Level with the element's centre, on the handle's own axis.
          const level = across ? Math.abs(x - (el.left + el.right) / 2) : Math.abs(y - (el.top + el.bottom) / 2);
          return { name: `${node.dataset.kind}-${node.dataset.side}`, all: node.hasAttribute("data-all"), own: !!top && node.contains(top), gap, inside, level, small: Math.min(el.width, el.height) < 60 };
        });
      }, selector);
      expect(result.filter(handle => handle.name.startsWith("margin")).length, selector).toBeLessThanOrEqual(4);
      expect(result.filter(handle => !handle.own), selector).toEqual([]);
      // A margin handle sits just past a full 44px resize zone; with text or a pin close by it may move out along its own axis, to 100px at most, on a straight line.
      expect(result.filter(handle => handle.gap > 100), selector).toEqual([]);
      expect(result.filter(handle => handle.all && !handle.inside), selector).toEqual([]);
      expect(result.filter(handle => handle.small && handle.name.startsWith("margin") && handle.level > 24), selector).toEqual([]);
      expect(errors).toEqual([]);
      await page.close();
    }
  });

  it("keeps a comment pin on top and fully on screen beside a short button's and a small pill's handles", async () => {
    for (const selector of ["#cta", ".pill.warn"]) {
      const { page, errors } = await playgroundSelect(selector);
      // Rendering clears stand-in pins, so each read puts it back on the element's top-left corner.
      const read = () => page.evaluate(selector => {
        const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
        const el = document.querySelector(selector)!.getBoundingClientRect();
        let pin = root.querySelector<HTMLElement>(".test-pin");
        if (!pin) {
          pin = document.createElement("button");
          pin.className = "pin test-pin";
          Object.assign(pin.style, { left: `${el.left - 12}px`, top: `${el.top - 12}px`, width: "24px", height: "24px" });
          root.querySelector(".pins")!.append(pin);
        }
        const box = pin.getBoundingClientRect(), top = root.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return { on: !!top && pin.contains(top), box: box.toJSON(), width: innerWidth, height: innerHeight };
      }, selector);
      await read();
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      await expect.poll(async () => (await read()).on, selector).toBe(true);
      const { box, width, height } = await read();
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
      expect(box.bottom).toBeLessThanOrEqual(height);
      expect(errors).toEqual([]);
      await page.close();
    }
  });

  it("shows the corner resize squares after a tap and keeps only side zones that are a full finger tall on a short button", async () => {
    const { page, errors } = await playgroundSelect("#cta");
    const result = await page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      const handle = (name: string) => root.querySelector<HTMLElement>(`.design-geometry__handle[data-handle="${name}"]`)!;
      return {
        opacity: getComputedStyle(handle("se")).opacity,
        corners: ["nw", "ne", "sw", "se"].map(name => handle(name).getClientRects().length > 0),
        east: handle("e").getClientRects().length > 0, west: handle("w").getClientRects().length > 0,
      };
    });
    expect(result.opacity).toBe("1");
    expect(result.corners).toEqual([true, true, true, true]);
    // A 43px button leaves under 44px between its corner zones, so its side zones are dropped rather than made small.
    expect(result.east || result.west).toBe(false);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("makes the expanded sheet's Comment button a 44px box of its own", async () => {
    const { page, errors } = await phone();
    await select(page, "#big");
    await expandSheet(page);
    const box = await page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      const rect = root.querySelector<HTMLElement>(".design-inspector__actions button:last-child")!.getBoundingClientRect();
      return [rect.width, rect.height];
    });
    expect(box[0]).toBeGreaterThanOrEqual(44);
    expect(box[1]).toBeGreaterThanOrEqual(44);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("tucks notices under the open sheet's top edge as a full-width strip, clear of the page header", async () => {
    const { page, errors } = await phone();
    await select(page, "#big");
    await expandSheet(page);
    const layout = await page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      const notice = document.createElement("div");
      notice.className = "toast floating-notice";
      notice.textContent = "Comments didn’t load.";
      root.append(notice);
      const panel = root.querySelector(".design-inspector")!;
      const strip = notice.getBoundingClientRect(), sheet = panel.getBoundingClientRect();
      const x = sheet.left + sheet.width / 2;
      return {
        left: strip.left - sheet.left, right: sheet.right - strip.right, top: strip.top, tuck: strip.bottom - sheet.top,
        // Nothing of the page shows between the strip and the sheet, and the sheet stays on top where they meet.
        above: notice.contains(root.elementFromPoint(x, sheet.top - 1)), under: panel.contains(root.elementFromPoint(x, sheet.top + 2)),
      };
    });
    // Same width as the sheet below it.
    expect(layout.left).toBe(0);
    expect(layout.right).toBe(0);
    expect(layout.tuck).toBe(24);
    expect(layout.above).toBe(true);
    expect(layout.under).toBe(true);
    expect(layout.top).toBeGreaterThan(120);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("gives the notice's Try again and close buttons 44px tap areas without resizing them", async () => {
    const { page, errors } = await phone();
    await select(page, "#big");
    await expandSheet(page);
    const reaches = await page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      const notice = document.createElement("div");
      notice.className = "toast floating-notice";
      notice.innerHTML = '<span>Comments didn’t load.</span><button class="notice-action">Try again</button><button class="icon" aria-label="Dismiss notice">×</button>';
      root.append(notice);
      return [...notice.querySelectorAll("button")].map(node => {
        const box = node.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
        const hits = (dx: number, dy: number) => root.elementFromPoint(x + dx, y + dy) === node;
        return { size: [box.width, box.height], reach: [hits(0, -21) && hits(0, 21), hits(-21, 0) && hits(21, 0)] };
      });
    });
    expect(reaches[0]!.size[1]).toBeLessThan(44);
    expect(reaches[1]!.size).toEqual([24, 24]);
    for (const { reach } of reaches) expect(reach).toEqual([true, true]);
    expect(errors).toEqual([]);
    await page.close();
  });
});
