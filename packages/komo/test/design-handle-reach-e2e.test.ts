import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expandSheet, openDesign } from "./design-e2e";

// Canvas handles on the playground page: resize areas stay theirs, handles are keyboard reachable and named, and nothing covers them.
const chrome = [process.env.KOMO_E2E_CHROME, "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path): path is string => !!path && existsSync(path));
let directory: string, origin: string;
let server: Server, browser: Browser, playground = "";

const html = `<html><meta name="viewport" content="width=device-width,initial-scale=1"><main>hi</main><script type="module" src="/entry.js"></script></html>`;

beforeAll(async () => {
  if (!chrome) return;
  playground = (await readFile(resolve("playground/index.html"), "utf8")).replace("/fixture.js", "/entry.js");
  directory = await mkdtemp(join(tmpdir(), "komo-handle-reach-"));
  await build({
    stdin: { contents: `
      import { initPalette } from ${JSON.stringify(resolve("src/index.ts"))};
      window.fetch=async()=>Response.json({threads:[],guests:true});
      window.palette=initPalette({endpoint:location.origin,project:'handle-reach',repo:'example/review',branch:'fixture',restoreOpen:false,pollInterval:60000,design:{}});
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


const shadow = `[...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!`;

const settle = (page: Page) => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));

async function playgroundSelect(selector: string, size = { width: 390, height: 844 }) {
  const phone = size.width < 600;
  const page = await browser.newPage({ viewport: size, reducedMotion: "reduce", hasTouch: phone, isMobile: phone });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(`${error.message}\n${error.stack}`));
  await page.goto(`${origin}/playground`);
  await page.waitForFunction(() => !!(window as any).palette);
  await openDesign(page);
  await page.evaluate(() => {
    const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
    [...root.querySelectorAll<HTMLElement>("button")].find(button => button.textContent === "Use 100%")?.click();
  });
  await settle(page);
  await page.evaluate(() => scrollTo(0, 0));
  if (phone) await page.locator(selector).tap(); else await page.locator(selector).click();
  await page.locator(".design-inspector .design-inspector__controls").waitFor({ state: "attached" });
  await settle(page);
  return { page, errors };
}

/** For every resize handle drawn: the share of its hit area (sampled on a grid) that returns it, and what owns its dot. */
const resizeReach = (page: Page) => page.evaluate(() => {
  const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
  return [...root.querySelectorAll<HTMLElement>(".design-geometry__handle")].filter(node => node.getClientRects().length).map(node => {
    const box = node.getBoundingClientRect(), name = node.dataset.handle!;
    let hit = 0, total = 0; const misses: string[] = [];
    for (let i = 0; i < 11; i++) for (let j = 0; j < 11; j++) {
      const x = box.left + 1.5 + (box.width - 3) * i / 10, y = box.top + 1.5 + (box.height - 3) * j / 10;
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
      total++;
      const top = root.elementFromPoint(x, y);
      if (top && node.contains(top)) hit++; else misses.push(Math.round(x) + ',' + Math.round(y) + ':' + (top ? (top.closest('[class]')?.className ?? top.tagName) : 'none'));
    }
    const style = getComputedStyle(node), dx = box.left + parseFloat(style.getPropertyValue("--x")) + 3.5, dy = box.top + parseFloat(style.getPropertyValue("--y")) + 3.5;
    const dot = root.elementFromPoint(dx, dy);
    return { name, misses: misses.slice(0, 4), share: total ? hit / total : 1, dot: !!dot && node.contains(dot), box: [box.left, box.top, box.width, box.height].map(Math.round), at: dot?.className + ":" + ((dot as HTMLElement)?.dataset?.handle ?? (dot as HTMLElement)?.dataset?.kind ?? "") + ":" + ((dot as HTMLElement)?.dataset?.side ?? "") };
  });
});

describe.skipIf(!chrome)("canvas handle reach", () => {
  it("returns the matching resize handle for 95% of every touch resize area and for each dot on the headline, a short button and a full-width card", async () => {
    for (const selector of ["#hero-title", "#cta", "#kpi-customers"]) {
      const { page, errors } = await playgroundSelect(selector);
      const reach = await resizeReach(page);
      expect(reach.filter(r => r.name.length === 2).length, selector).toBe(4);
      // Spacing handles never take a resize area's hits or its dot.
      expect(reach.filter(r => r.name.length === 2 && r.share < 0.95).map(r => [r.name, r.share, r.misses]), selector).toEqual([]);
      expect(reach.filter(r => !r.dot).map(r => r.name), selector).toEqual([]);
      expect(errors).toEqual([]);
      await page.close();
    }
  });

  it("keeps the east and west resize areas on a short button", async () => {
    const { page } = await playgroundSelect("#cta");
    const names = (await resizeReach(page)).map(r => r.name).sort();
    expect(names).toEqual(["e", "n", "ne", "nw", "s", "se", "sw", "w"]);
    await page.close();
  });

  it("widens the short button from its top-right dot without moving a margin", async () => {
    const { page, errors } = await playgroundSelect("#cta");
    const read = () => page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      const node = root.querySelector<HTMLElement>('.design-geometry__handle[data-handle="ne"]')!, box = node.getBoundingClientRect(), style = getComputedStyle(node);
      const el = document.querySelector("#cta")!, rect = el.getBoundingClientRect(), css = getComputedStyle(el);
      return { x: box.left + parseFloat(style.getPropertyValue("--x")) + 3.5, y: box.top + parseFloat(style.getPropertyValue("--y")) + 3.5, width: rect.width, margin: css.margin };
    });
    const before = await read();
    const client = await page.context().newCDPSession(page);
    const touch = (type: string, x: number) => client.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: before.y }] });
    await touch("touchStart", before.x);
    for (let i = 1; i <= 6; i++) await touch("touchMove", before.x - i * 5);
    await touch("touchEnd", before.x - 30);
    await settle(page);
    const after = await read();
    expect(Math.abs(after.width - before.width)).toBeGreaterThan(10);
    expect(after.margin).toBe(before.margin);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("never puts a full-width card's side margin handle inside it, and keeps any it shows clear of every resize area", async () => {
    const { page } = await playgroundSelect("#kpi-customers");
    const result = await page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      const el = document.querySelector("#kpi-customers")!.getBoundingClientRect();
      const zones = [...root.querySelectorAll<HTMLElement>(".design-geometry__handle")].filter(n => n.getClientRects().length).map(n => n.getBoundingClientRect());
      return [...root.querySelectorAll<HTMLElement>('.design-spacing__handle[data-kind="margin"]')].filter(n => ["left", "right"].includes(n.dataset.side!) && n.getClientRects().length).map(n => {
        const b = n.getBoundingClientRect(), cx = (b.left + b.right) / 2;
        const overlap = zones.filter(z => b.left < z.right - 0.5 && z.left < b.right - 0.5 && b.top < z.bottom - 0.5 && z.top < b.bottom - 0.5).length;
        return { side: n.dataset.side, onScreen: b.left >= 0 && b.right <= innerWidth, inside: cx > el.left && cx < el.right, overlap };
      });
    });
    // A card as wide as the screen has no clear spot beside it, so its side handles are hidden; the sheet's margin field still sets them.
    expect(result.filter(r => !r.onScreen || r.inside || r.overlap)).toEqual([]);
    await page.close();
  });

  it("leaves a small label uncovered by the padding handle: both status pills", async () => {
    for (const selector of [".pill.warn", "#row-1 .pill"]) {
      const { page } = await playgroundSelect(selector);
      const covered = await page.evaluate((selector) => {
        const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
        const el = document.querySelector(selector)!, range = document.createRange();
        range.selectNodeContents(el);
        const text = range.getBoundingClientRect(), hit: string[] = [];
        for (let i = 0; i <= 8; i++) for (const j of [0.3, 0.5, 0.7]) {
          const top = root.elementFromPoint(text.left + (text.width * i) / 8, text.top + text.height * j);
          if (top?.closest(".design-spacing__handle[data-kind=padding]")) hit.push(`${i}`);
        }
        return hit;
      }, selector);
      expect(covered, selector).toEqual([]);
      await page.close();
    }
  });

  it("makes the canvas handles one named tab stop that arrows walk and Shift and an arrow adjust", async () => {
    const { page, errors } = await playgroundSelect("#hero-title", { width: 1280, height: 800 });
    const read = () => page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      const all = [...root.querySelectorAll<HTMLElement>(".design-geometry__handle, .design-spacing__handle")].filter(node => node.getClientRects().length);
      const active = root.activeElement as HTMLElement | null;
      return {
        stops: all.filter(node => node.tabIndex === 0).length,
        labels: all.map(node => node.getAttribute("aria-label") ?? ""),
        active: active?.getAttribute("aria-label") ?? active?.className ?? "",
        height: document.querySelector("#hero-title")!.getBoundingClientRect().height,
        marginTop: parseFloat(getComputedStyle(document.querySelector("#hero-title")!).marginTop),
      };
    });
    const first = await read();
    expect(first.stops).toBe(1);
    expect(first.labels.filter(label => !label)).toEqual([]);
    expect(first.labels.filter(label => label.startsWith("Resize ")).length).toBeGreaterThanOrEqual(4);
    expect(first.labels.filter(label => /^(Top|Right|Bottom|Left) (margin|padding)$|^All padding sides$/.test(label)).length).toBeGreaterThan(0);
    // M focuses the selection, Tab enters the handles, and arrows walk them.
    await page.keyboard.press("m");
    await page.keyboard.press("Tab");
    const entered = (await read()).active;
    expect(entered).toMatch(/^(Resize|Top|Right|Bottom|Left|All)/);
    await page.keyboard.press("ArrowRight");
    const next = (await read()).active;
    expect(next).not.toBe(entered);
    await page.keyboard.press("ArrowLeft");
    expect((await read()).active).toBe(entered);
    // The bottom edge: Shift and an arrow adds ten pixels, Enter then an arrow one.
    while (!(await read()).active.startsWith("Resize bottom edge")) await page.keyboard.press("ArrowRight");
    const before = (await read()).height;
    await page.keyboard.press("Shift+ArrowDown");
    await expect.poll(async () => Math.round((await read()).height - before)).toBe(10);
    const pressed = () => page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      const node = root.activeElement as HTMLElement;
      return [node.getAttribute("aria-pressed"), node.hasAttribute("data-fine")];
    });
    expect(await pressed()).toEqual(["false", false]);
    await page.keyboard.press("Enter");
    expect(await pressed()).toEqual(["true", true]);
    await page.keyboard.press("ArrowDown");
    await expect.poll(async () => Math.round((await read()).height - before)).toBe(11);
    // Escape ends fine mode, then leaves the handles for the selection, which stays selected.
    await page.keyboard.press("Escape");
    expect(await pressed()).toEqual(["false", false]);
    expect((await read()).active).toBe("Resize bottom edge");
    await page.keyboard.press("Escape");
    expect((await read()).active).toMatch(/^(Move or resize|Resize) h1#hero-title/);
    // A margin handle names its value and follows the keys.
    await page.keyboard.press("Tab");
    while (!(await read()).active.startsWith("Top margin")) await page.keyboard.press("ArrowRight");
    const margin = (await read()).marginTop;
    await page.keyboard.press("Shift+ArrowUp");
    await expect.poll(async () => (await read()).marginTop - margin).toBe(10);
    await expect.poll(() => page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      return (root.activeElement as HTMLElement).getAttribute("aria-valuetext");
    })).toBe(`Top margin ${margin + 10}px`);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps the quick bar off the 44px area around every margin handle at 1280", async () => {
    for (const selector of ["#hero-title", "#kpi-customers", "#kpi-revenue"]) {
      const { page, errors } = await playgroundSelect(selector, { width: 1280, height: 800 });
      const found = await page.evaluate(() => {
        const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
        const bar = root.querySelector(".design-quickbar")!.getBoundingClientRect();
        const handles = [...root.querySelectorAll<HTMLElement>(".design-spacing__handle[data-kind=margin]")].filter(node => node.getClientRects().length);
        const covered = handles.filter(node => {
          const b = node.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
          return x + 22 > bar.left && x - 22 < bar.right && y + 22 > bar.top && y - 22 < bar.bottom;
        }).map(node => node.dataset.side);
        return { handles: handles.length, bar: bar.width, covered };
      });
      expect(found.handles, selector).toBeGreaterThan(0);
      expect(found.bar, selector).toBeGreaterThan(0);
      expect(found.covered, selector).toEqual([]);
      expect(errors).toEqual([]);
      await page.close();
    }
  });

  it("takes a comment pin out while the open phone sheet covers it, and keeps one that shows", async () => {
    const { page, errors } = await playgroundSelect("#hero-title");
    await expandSheet(page);
    await settle(page);
    // Rendering clears the stand-ins, so each read puts them back.
    const read = () => page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      const sheet = root.querySelector(".design-inspector")!.getBoundingClientRect();
      const make = (name: string, x: number, y: number) => {
        let pin = root.querySelector<HTMLElement>("." + name);
        if (!pin) {
          pin = document.createElement("button");
          pin.className = "pin " + name;
          Object.assign(pin.style, { left: `${x}px`, top: `${y}px` });
          root.querySelector(".pins")!.append(pin);
        }
        const style = getComputedStyle(pin);
        return { visibility: style.visibility, events: style.pointerEvents };
      };
      return { sheetTop: Math.round(sheet.top), under: make("under-pin", 150, sheet.top + sheet.height / 2), clear: make("clear-pin", 150, 120) };
    });
    await expect.poll(async () => (await read()).under).toEqual({ visibility: "hidden", events: "none" });
    const read2 = await read();
    expect(read2.sheetTop).toBeGreaterThan(150);
    expect(read2.clear.visibility).toBe("visible");
    expect(errors).toEqual([]);
    await page.close();
  });

  it("takes out a comment pin the folded sheet only partly covers, from sight, taps and the tab order", async () => {
    const { page, errors } = await playgroundSelect("#hero-title");
    await settle(page);
    const read = () => page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      const sheet = root.querySelector<HTMLElement>(".design-inspector")!;
      const top = sheet.getBoundingClientRect().top;
      const make = (name: string, y: number) => {
        let pin = root.querySelector<HTMLElement>("." + name);
        if (!pin) {
          pin = document.createElement("button");
          pin.className = "pin " + name;
          Object.assign(pin.style, { left: "150px", top: `${y}px`, width: "34px", height: "34px" });
          root.querySelector(".pins")!.append(pin);
          // Wherever the pin style puts it, move it so its box starts `y` from the top of the screen.
          pin.style.top = `${y - pin.getBoundingClientRect().top + y}px`;
        }
        pin.focus();
        const box = pin.getBoundingClientRect(), hit = root.elementFromPoint(box.left + 17, box.top + 5);
        return { visibility: getComputedStyle(pin).visibility, focused: root.activeElement === pin, tappable: !!hit && pin.contains(hit), straddles: box.top < top && box.bottom > top };
      };
      return { folded: sheet.hasAttribute("data-folded"), partial: make("partial-pin", top - 14), clear: make("clear-pin", 120) };
    });
    await expect.poll(async () => (await read()).partial.visibility).toBe("hidden");
    const result = await read();
    expect(result.folded).toBe(true);
    expect(result.partial).toMatchObject({ visibility: "hidden", focused: false, tappable: false, straddles: true });
    expect(result.clear).toMatchObject({ visibility: "visible", focused: true });
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps the short button's padding grip off its label and every resize area, and gives its side zones a finger's height", async () => {
    for (const selector of ["#cta", "#hero-title"]) {
      const { page, errors } = await playgroundSelect(selector);
      const found = await page.evaluate(selector => {
        const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
        const el = document.querySelector(selector)!, range = document.createRange();
        range.selectNodeContents(el);
        const text = range.getBoundingClientRect(), onLabel: number[] = [];
        for (let i = 0; i <= 20; i++) {
          const top = root.elementFromPoint(text.left + (text.width * i) / 20, text.top + text.height / 2);
          if (top?.closest(".design-spacing__handle[data-kind=padding]")) onLabel.push(i);
        }
        const shown = [...root.querySelectorAll<HTMLElement>(".design-spacing__handle")].filter(node => node.getClientRects().length);
        const all = shown.find(node => node.hasAttribute("data-all"))?.getBoundingClientRect();
        const zones = [...root.querySelectorAll<HTMLElement>(".design-geometry__handle")].filter(node => node.getClientRects().length);
        const sides = Object.fromEntries(["e", "w"].map(name => { const box = zones.find(node => node.dataset.handle === name)?.getBoundingClientRect(); return [name, box ? [Math.round(box.width), Math.round(box.height)] : null]; }));
        const overlap = all ? zones.filter(zone => { const b = zone.getBoundingClientRect(); return all.left < b.right - 0.5 && b.left < all.right - 0.5 && all.top < b.bottom - 0.5 && b.top < all.bottom - 0.5; }).length : 0;
        return { onLabel, overlap, sides };
      }, selector);
      if (selector === "#cta") {
        expect(found.onLabel, selector).toEqual([]);
        expect(found.overlap, selector).toBe(0);
      }
      for (const side of ["e", "w"]) {
        expect(found.sides[side]![0], `${selector} ${side} width`).toBeGreaterThanOrEqual(44);
        expect(found.sides[side]![1], `${selector} ${side} height`).toBeGreaterThanOrEqual(44);
      }
      expect(errors).toEqual([]);
      await page.close();
    }
  });
});
