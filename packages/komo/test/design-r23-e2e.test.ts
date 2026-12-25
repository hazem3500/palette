import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDesign } from "./design-e2e";

const chrome = [process.env.KOMO_E2E_CHROME, "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path): path is string => !!path && existsSync(path));
let directory: string, origin: string;
let server: Server, browser: Browser, playground = "";

beforeAll(async () => {
  if (!chrome) return;
  playground = (await readFile(resolve("playground/index.html"), "utf8")).replace("/fixture.js", "/entry.js");
  directory = await mkdtemp(join(tmpdir(), "komo-r23-"));
  await build({
    stdin: { contents: `
      import { initPalette } from ${JSON.stringify(resolve("src/index.ts"))};
      window.fetch=async()=>Response.json({threads:[],guests:true});
      window.palette=initPalette({endpoint:location.origin,project:'r23',repo:'example/review',branch:'fixture',restoreOpen:false,pollInterval:60000,design:{}});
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

async function open(selector: string, phone: boolean, setup?: () => void) {
  const page = await browser.newPage(phone
    ? { viewport: { width: 390, height: 844 }, reducedMotion: "reduce", hasTouch: true, isMobile: true }
    : { viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(`${error.message}\n${error.stack}`));
  await page.goto(`${origin}/playground`);
  await page.waitForFunction(() => !!(window as any).palette);
  await openDesign(page);
  await page.evaluate(() => scrollTo(0, 0));
  if (setup) { await page.evaluate(setup); await frames(page); }
  if (phone) await page.locator(selector).tap(); else await page.locator(selector).click();
  await page.locator(".design-inspector .design-inspector__controls").waitFor({ state: "attached" });
  await frames(page);
  return { page, errors };
}


type Box = { left: number; top: number; right: number; bottom: number };
const meets = (a: Box, b: Box) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
/** The boxes of the text under `selector`, or of all page text when it is empty. */
const textOf = (page: Page, selector: string) => page.evaluate((selector) => {
  const scope = selector ? document.querySelector(selector)! : document.body, walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT), range = document.createRange(), boxes: Box[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue?.trim() || node.parentElement!.closest("script,style")) continue;
    range.selectNodeContents(node);
    for (const box of range.getClientRects()) if (box.width && box.height) boxes.push(box.toJSON());
  }
  return boxes;
}, selector);
const inRoot = <T,>(page: Page, run: string) => page.evaluate(`(() => { const root = ${shadow}; return (${run})(root); })()`) as Promise<T>;

describe.skipIf(!chrome)("Design mode visual fixes", () => {
  it("keeps Design controls within reach after changing Frame zoom with the inspector open", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    const bar = page.locator(".design-quickbar");
    const stage = page.locator(".frame-scale");
    const active = () => inRoot<string>(page, 'root => root.activeElement?.className');
    const layers = page.locator(".design-geometry, .design-spacing");
    try {
      await page.goto(`${origin}/playground`);
      await page.waitForFunction(() => !!(window as any).palette);
      await page.keyboard.press("d");
      await page.locator("#kpi-revenue").click({ position: { x: 12, y: 6 } });
      await expect.poll(() => page.locator(".design-inspector__target").textContent()).toMatch(/#kpi-revenue$/);
      await page.getByRole("button", { name: "Open the full inspector" }).click();
      await expect.poll(active).toBe("design-inspector__heading");
      await expect.poll(() => stage.textContent()).toBe("100%");
      await page.keyboard.press("Shift+Digit1");
      await expect.poll(() => stage.textContent()).toBe("67%");
      await page.keyboard.press("Shift+Digit0");
      await expect.poll(() => stage.textContent()).toBe("100%");
      expect((await page.locator("#kpi-revenue").boundingBox())!.x).toBeLessThan(24);
      await expect.poll(() => layers.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).clipPath.endsWith("24px)")))).toEqual([true, true]);
      await bar.waitFor();
      const inspector = page.getByRole("dialog", { name: "Design mode inspector" });
      const quick = await inRoot<Box>(page, 'root => root.querySelector(".design-quickbar").getBoundingClientRect().toJSON()');
      expect(quick.right).toBeLessThan((await inspector.boundingBox())!.x);
      expect(await active()).toBe("design-inspector__heading");
      await page.keyboard.press("F2");
      expect(await inRoot<boolean>(page, 'root => !!root.activeElement?.closest(".design-quickbar")')).toBe(true);

      await page.setViewportSize({ width: 770, height: 800 });
      await frames(page);
      await inspector.getByRole("button", { name: "Select parent section" }).click();
      await frames(page);
      await bar.waitFor({ state: "hidden" });
      await inspector.getByRole("button", { name: "Close inspector" }).click();
      await bar.waitFor();
      await expect.poll(active).toBe("design-geometry__frame");
      expect(await page.locator(".design-inspector__target").textContent()).toBe("section");
      await expect.poll(() => layers.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).clipPath))).toEqual(["none", "none"]);
    } finally { await page.close(); }
  });

  it("places the quick bar clear of the page text, near the selection, inside the viewport", async () => {
    const { page, errors } = await open("#hero-title", false);
    await frames(page);
    const quick = await inRoot<Box>(page, `root => root.querySelector(".design-quickbar").getBoundingClientRect().toJSON()`);
    const title = await page.locator("#hero-title").boundingBox();
    const subtitle = await textOf(page, ".hero p");
    expect(subtitle.length).toBeGreaterThan(0);
    for (const line of subtitle) expect(meets(quick, line)).toBe(false);
    for (const line of await textOf(page, "")) expect(meets(quick, line), JSON.stringify(line)).toBe(false);
    expect(quick.left).toBeGreaterThanOrEqual(0);
    expect(quick.top).toBeGreaterThanOrEqual(0);
    expect(quick.bottom).toBeLessThanOrEqual(800);
    expect(Math.abs(quick.top - title!.y) < 300 || Math.abs(quick.left - title!.x) < 800).toBe(true);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("moves a comment pin off the selection's handles and padding band, and puts it back on deselect", async () => {
    const { page, errors } = await open("#kpi-revenue", false);
    const plant = () => inRoot<void>(page, `root => {
      const band = root.querySelector(".design-spacing__band[data-kind=padding][data-side=left]").getBoundingClientRect();
      let pin = root.querySelector(".test-pin");
      if (!pin) { pin = document.createElement("button"); pin.className = "pin test-pin"; root.querySelector(".pins").append(pin); }
      Object.assign(pin.style, { left: "0px", top: "0px", width: "24px", height: "24px" });
      const at = pin.getBoundingClientRect();
      pin.style.left = band.left + band.width / 2 - 12 - at.left + "px";
      pin.style.top = band.top + band.height * 0.2 - 12 - at.top + "px";
    }`);
    await plant();
    const overlaps = () => inRoot<boolean>(page, `root => {
      const pin = root.querySelector(".test-pin").getBoundingClientRect();
      return [...root.querySelectorAll(".design-spacing__handle, .design-geometry__handle, .design-spacing__band[data-kind=padding]")].filter(node => node.getClientRects().length).some(node => { const box = node.getBoundingClientRect(); return pin.left < box.right && pin.right > box.left && pin.top < box.bottom && pin.bottom > box.top; });
    }`);
    await expect.poll(async () => { await frames(page); return overlaps(); }).toBe(false);
    const point = await page.evaluate(() => {
      for (let y = innerHeight - 4; y > 0; y -= 24) for (let x = 4; x < innerWidth; x += 24) {
        const node = document.elementFromPoint(x, y);
        if (node === document.body || node === document.documentElement || node === document.querySelector("main")) return [x, y];
      }
      return null;
    });
    await page.mouse.click(point![0], point![1]);
    await page.locator(".design-inspector__empty").waitFor();
    await expect.poll(() => inRoot<boolean>(page, `root => !root.querySelector(".test-pin").style.getPropertyValue("--nudge") && !root.querySelector(".test-pin").style.getPropertyValue("--nudge-y")`)).toBe(true);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps the phone padding handle off the element's text", async () => {
    const { page, errors } = await open("#kpi-revenue", true);
    await page.waitForTimeout(300);
    const own = await textOf(page, "#kpi-revenue");
    const handles = await inRoot<Box[]>(page, `root => [...root.querySelectorAll(".design-spacing__handle[data-kind=padding]")].filter(node => !node.hidden).map(node => { const b = node.getBoundingClientRect(); const x = (b.left + b.right) / 2, y = (b.top + b.bottom) / 2; return { left: x - 11, right: x + 11, top: y - 11, bottom: y + 11, hitW: b.width, hitH: b.height }; })`);
    expect(handles.length).toBeGreaterThan(0);
    for (const handle of handles as (Box & { hitW: number; hitH: number })[]) {
      expect(Math.min(handle.hitW, handle.hitH)).toBeGreaterThanOrEqual(44);
      for (const line of own) expect(meets(handle, line)).toBe(false);
    }
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps the pin's touch target outside a phone selection and leaves the resize corner reachable", async () => {
    const { page, errors } = await open("#hero-title", true);
    try {
      await inRoot<void>(page, `root => {
        const box = root.querySelector(".design-geometry__frame").getBoundingClientRect();
        const pin = document.createElement("button");
        pin.className = "pin test-pin";
        pin.addEventListener("click", () => { pin.dataset.tapped = ""; });
        Object.assign(pin.style, { left: "0px", top: "0px", width: "34px", height: "34px" });
        root.querySelector(".pins").append(pin);
        const at = pin.getBoundingClientRect();
        pin.style.left = box.right - 38 - at.left + "px";
        pin.style.top = box.top + 10 - at.top + "px";
      }`);
      await expect.poll(() => inRoot<boolean>(page, `root => {
        const pin = root.querySelector(".test-pin"), r = pin.getBoundingClientRect();
        const box = root.querySelector(".design-geometry__frame").getBoundingClientRect();
        const handle = root.querySelector(".design-geometry__handle[data-handle=ne]");
        const h = handle.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        return r.width === 34 && r.height === 34
          && (r.bottom <= box.top || r.top >= box.bottom || r.right <= box.left || r.left >= box.right)
          && root.elementFromPoint(x, y) === pin && root.elementFromPoint(r.left - 3, y) !== pin
          && !handle.hidden && h.width >= 44 && h.height >= 44
          && root.elementFromPoint(Math.min(innerWidth - 1, h.left + h.width / 2), h.top + h.height / 2) === handle;
      }`)).toBe(true);
      const mark = (await page.locator(".test-pin").boundingBox())!;
      await page.touchscreen.tap(mark.x + mark.width / 2, mark.y + mark.height / 2);
      await expect.poll(() => page.locator(".test-pin").getAttribute("data-tapped")).toBe("");

      const outside = { x: mark.x - 3, y: mark.y + mark.height / 2 };
      await page.locator(".test-pin").evaluate(pin => pin.removeAttribute("data-tapped"));
      await page.evaluate(async ({ x, y }) => {
        const button = document.createElement("button");
        button.id = "moving-host-action";
        Object.assign(button.style, { position: "fixed", left: "0", top: "0", width: "40px", height: "30px", zIndex: "10" });
        document.body.append(button);
        await button.animate([{ transform: "none" }, { transform: `translate(${x - 30}px, ${y - 15}px)` }], { duration: 30, fill: "forwards" }).finished;
      }, outside);
      expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id, outside)).toBe("moving-host-action");
      await page.touchscreen.tap(outside.x, outside.y);
      expect(await page.locator(".test-pin").getAttribute("data-tapped")).toBeNull();
      expect(errors).toEqual([]);
    } finally { await page.close(); }
  });

  it.each(["label", "shadow button"])("keeps a native %s tappable next to a displaced pin", async (control) => {
    const { page, errors } = await open("#hero-title", true);
    try {
      await page.evaluate((control) => {
        const probe = document.createElement(control === "label" ? "label" : "div");
        probe.id = "host-probe";
        Object.assign(probe.style, { position: "absolute", top: "1px", right: "9px", width: "63px", height: "45px" });
        if (probe instanceof HTMLLabelElement) {
          const input = document.createElement("input");
          input.type = "checkbox";
          input.id = probe.htmlFor = "host-checkbox";
          document.querySelector("header")!.append(input);
          probe.textContent = "Host action";
        } else {
          Object.assign(probe.style, { right: "71px", width: "1px" });
          const button = document.createElement("button");
          button.textContent = "Host action";
          Object.assign(button.style, { width: "63px", height: "100%", transform: "translateX(1px)" });
          button.addEventListener("click", () => { probe.dataset.tapped = ""; });
          probe.attachShadow({ mode: "open" }).append(button);
        }
        document.querySelector("header")!.append(probe);
      }, control);
      const resting = await inRoot<number[]>(page, `root => {
        const frame = root.querySelector(".design-geometry__frame").getBoundingClientRect();
        const pin = document.createElement("button");
        pin.className = "pin test-pin";
        Object.assign(pin.style, { left: (frame.right - 38) + "px", top: (frame.top + 10) + "px", transform: "none" });
        root.querySelector(".pins").append(pin);
        const { x, y } = pin.getBoundingClientRect();
        return [x, y];
      }`);
      await expect.poll(async () => {
        const { x, y } = (await page.locator(".test-pin").boundingBox())!;
        return [x, y];
      }).not.toEqual(resting);
      // Design still picks the page element here. Browse lets its native action run.
      expect(await page.evaluate(() => document.elementFromPoint(333, 27)?.id)).toBe("host-probe");
      await page.keyboard.press("v");
      await page.touchscreen.tap(333, 27);
      if (control === "label") expect(await page.locator("#host-checkbox").isChecked()).toBe(true);
      else expect(await page.locator("#host-probe").getAttribute("data-tapped")).toBe("");
      expect(errors).toEqual([]);
    } finally { await page.close(); }
  });

  it("makes a named element's Select parent a 28px icon button beside Close", async () => {
    const { page, errors } = await open("#hero-title", false);
    try {
      const head = await inRoot<{ named: boolean; order: string[]; parent: Box & { svg: boolean } }>(page, `root => {
        const heading = root.querySelector(".design-inspector__heading");
        const parent = heading.querySelector(".design-inspector__parent");
        return {
          named: !!heading.querySelector(".design-inspector__identity[data-named]"),
          order: [...heading.children].filter(node => node.getClientRects().length).map(node => node.className.split(" ")[0]),
          parent: { ...parent.getBoundingClientRect().toJSON(), svg: !!parent.querySelector("svg") },
        };
      }`);
      expect(head.named).toBe(true);
      // After the name, first of the heading's icon actions (the spacing eye, then Close).
      expect(head.order[head.order.indexOf("design-inspector__identity") + 1]).toBe("design-inspector__parent");
      expect(head.order.at(-1)).toBe("design-inspector__close");
      expect([Math.round(head.parent.right - head.parent.left), Math.round(head.parent.bottom - head.parent.top), head.parent.svg]).toEqual([28, 28, true]);
      await page.getByRole("button", { name: /^Select parent / }).click();
      await frames(page);
      expect(await page.locator(".design-inspector__target").textContent()).not.toBe("h1#hero-title");
      expect(errors).toEqual([]);
    } finally { await page.close(); }
  });

  it("keeps displaced pins separately tappable", async () => {
    const { page, errors } = await open("#hero-title", true);
    try {
      await inRoot(page, `root => {
        for (const x of [160, 199]) {
          const pin = document.createElement("button");
          pin.className = "pin test-pin";
          pin.addEventListener("click", () => { pin.dataset.tapped = ""; });
          Object.assign(pin.style, { left: x + "px", top: "66px", transform: "none" });
          root.querySelector(".pins").append(pin);
        }
      }`);
      const readPins = () => inRoot<{ x: number; y: number; ownsCenter: boolean }[]>(page, `root =>
        [...root.querySelectorAll(".test-pin")].map(pin => {
          const r = pin.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
          return { x, y, ownsCenter: root.elementFromPoint(x, y) === pin };
        })`);
      await expect.poll(async () => {
        const [a, b] = await readPins();
        return a.ownsCenter && b.ownsCenter && (Math.abs(a.x - b.x) >= 34 || Math.abs(a.y - b.y) >= 34);
      }).toBe(true);
      const [a, b] = await readPins();
      for (const pin of [a, b]) await page.touchscreen.tap(pin.x, pin.y);
      expect(await page.locator(".test-pin[data-tapped]").count()).toBe(2);
      expect(errors).toEqual([]);
    } finally { await page.close(); }
  });

  it("keeps a pin reachable in a narrow gap between page controls", async () => {
    const { page, errors } = await open("#hero-title", true);
    try {
      await inRoot(page, `root => {
        for (const [left, top, width, height] of [[0, 0, 200, 844], [240, 0, 150, 844], [200, 0, 40, 6], [200, 46, 40, 798]]) {
          const button = document.createElement("button");
          Object.assign(button.style, { position: "fixed", left: left + "px", top: top + "px", width: width + "px", height: height + "px" });
          document.body.append(button);
        }
        const pin = document.createElement("button");
        pin.className = "pin test-pin";
        Object.assign(pin.style, { left: "204px", top: "66px", transform: "none" });
        pin.addEventListener("click", () => { pin.dataset.tapped = ""; });
        root.querySelector(".pins").append(pin);
      }`);
      await expect.poll(() => inRoot(page, `root => {
        const pin = root.querySelector(".test-pin"), r = pin.getBoundingClientRect();
        return r.left >= 200 && r.right <= 240 && r.top >= 6 && r.bottom <= 46
          && root.elementFromPoint(r.left + 17, r.top + 17) === pin
          && root.elementFromPoint(r.left - 4, r.top + 17) !== pin;
      }`)).toBe(true);
      const { x, y } = (await page.locator(".test-pin").boundingBox())!;
      await page.touchscreen.tap(x + 17, y + 17);
      expect(await page.locator(".test-pin").getAttribute("data-tapped")).toBe("");
      expect(errors).toEqual([]);
    } finally { await page.close(); }
  });
});
