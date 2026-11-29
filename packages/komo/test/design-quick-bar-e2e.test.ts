import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDesign } from "./design-e2e";

// The quick bar holds the most-used fields beside the selection: never over it or its handles,
// still while edits resize it, moving with scrolls by translate alone, themed like Comments, and
// part of the folded bottom sheet on phones. The full inspector stays docked.
const chrome = [process.env.KOMO_E2E_CHROME, "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path): path is string => !!path && existsSync(path));
const shots = process.env.KOMO_SHOT_DIR;
let directory: string, origin: string;
let server: Server, browser: Browser;

const html = `<html><meta name="viewport" content="width=device-width,initial-scale=1"><style>
:root{--color-text:#131213;--color-page:#fafafa;--color-surface:#e8e8e8}
[data-mode=dark]{--color-text:#ededed;--color-page:#141414;--color-surface:#2a2a2a}
body{margin:0;background:var(--color-page);color:var(--color-text);font:16px system-ui,sans-serif}
main{box-sizing:border-box;min-height:2400px;padding:160px 40px}
.card{width:240px;padding:16px;border-radius:10px;background:var(--color-surface)}
#row{display:flex;gap:8px;margin-top:40px}#row>span{padding:8px;background:var(--color-surface)}
#swatch{width:80px;height:40px;margin-top:40px;background:#c2410c}
</style><main><article id="card" class="card">Example card</article>
<div id="row"><span>One</span><span>Two</span></div><div id="swatch"></div></main><script type="module" src="/entry.js"></script></html>`;

beforeAll(async () => {
  if (!chrome) return;
  if (shots) await mkdir(shots, { recursive: true });
  directory = await mkdtemp(join(tmpdir(), "komo-quick-bar-"));
  await build({
    stdin: { contents: `
      import { initPalette } from ${JSON.stringify(resolve("src/index.ts"))};
      const query=new URLSearchParams(location.search);
      document.documentElement.setAttribute('data-mode',query.get('theme')??'light');
      window.fetch=async()=>Response.json({threads:[],guests:true});
      document.body.append(document.createElement('aside'));
      window.palette=initPalette({endpoint:location.origin,project:'quick-bar',repo:'example/review',branch:'fixture',restoreOpen:false,pollInterval:60000,design:{}});
    `, resolveDir: process.cwd(), loader: "ts" },
    outdir: directory, entryNames: "entry", bundle: true, splitting: true, format: "esm", platform: "browser", target: "es2022",
  });
  server = createServer(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    if (path === "/") {
      response.setHeader("content-type", "text/html");
      response.end(html);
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
  server?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
});

type Box = { left: number; top: number; right: number; bottom: number; width: number; height: number };
const rect = (page: Page, selector: string): Promise<Box> => page.locator(selector).evaluate(node => node.getBoundingClientRect().toJSON());
const frames = (page: Page) => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

async function open(theme: "light" | "dark", viewport = { width: 1280, height: 800 }, reducedMotion: "reduce" | "no-preference" = "reduce", touch = false) {
  const page = await browser.newPage({ viewport, reducedMotion, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(`${error.message}\n${error.stack}`));
  await page.goto(`${origin}/?theme=${theme}`);
  await page.waitForFunction(() => !!(window as any).palette);
  await openDesign(page);
  return { page, errors };
}


const bar = ".design-quickbar";
const focused = (page: Page) => page.evaluate(() => {
  const host = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-quickbar"))!;
  const node = host.shadowRoot!.activeElement as HTMLElement | null;
  return node ? `${node.className}|${node.dataset.property ?? ""}` : "";
});
const field = (property: string) => `${bar} [data-field-property="${property}"] [data-property="${property}"]`;
const properties = (page: Page) => page.locator(`${bar} [data-field-property]`).evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.fieldProperty));
const translate = (page: Page) => page.locator(bar).evaluate(node => (node as HTMLElement).style.translate);
const grow = (box: Box, by: number): Box => ({ ...box, left: box.left - by, top: box.top - by, right: box.right + by, bottom: box.bottom + by });

async function pick(page: Page, selector: string) {
  await page.locator(selector).click();
  await page.locator(`${bar}:not([hidden]) [data-property="border-radius"]`).waitFor();
  await frames(page);
}

describe.skipIf(!chrome)("Design quick bar", () => {
  it("sits clear of the selection, its handles and the docked inspector, and holds still while edits resize it", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    expect(await page.locator(bar).getAttribute("role")).toBe("group");
    expect(await page.locator(bar).getAttribute("data-mode")).toBe("float");
    expect(await properties(page)).toEqual(["background-color", "border-radius", "font-size"]);
    const card = await rect(page, "#card"), quick = await rect(page, bar), panel = await rect(page, ".design-inspector");
    // Above the selection, past the reach of its handles and readouts.
    expect(quick.bottom).toBeLessThanOrEqual(card.top - 16);
    expect(overlaps(quick, grow(card, 16))).toBe(false);
    expect(overlaps(quick, panel)).toBe(false);
    // Every value shows in full: no input clips its digits.
    const clipped = await page.locator(`${bar} input`).evaluateAll((inputs) => inputs.filter((i) => i.scrollWidth > i.clientWidth).map((i) => (i as HTMLInputElement).value));
    expect(clipped).toEqual([]);
    if (shots) await page.screenshot({ path: join(shots, "design-quickbar-1280.png") });
    const at = await translate(page);
    // Arrow nudges and typed values preview live; the card grows, the bar stays.
    await page.locator(field("border-radius")).focus();
    await page.keyboard.press("ArrowUp");
    expect(await page.locator("#card").evaluate(node => (node as HTMLElement).style.borderRadius)).toBe("11px");
    await page.locator(field("font-size")).fill("40");
    await page.locator(field("font-size")).press("Enter");
    await frames(page);
    expect((await rect(page, "#card")).height).toBeGreaterThan(card.height + 10);
    expect(await translate(page)).toBe(at);
    // Undo in the docked inspector brings the bar's value back with it.
    await page.locator('.design-inspector__actions [aria-label="Undo"]').click();
    await expect.poll(() => page.locator(field("font-size")).inputValue()).toBe("16");
    // A scroll moves it with the selection, by translate alone.
    await page.locator("#card").hover();
    await frames(page);
    const before = { bar:(await rect(page, bar)).top, card: (await rect(page, "#card")).top };
    await page.evaluate(() => scrollBy(0, 60));
    await expect.poll(async () => (await rect(page, "#card")).top).toBeCloseTo(before.card - 60, -1);
    // It stays beside the card: above while there is room, else below, never over it.
    await expect.poll(async () => overlaps(await rect(page, bar), grow(await rect(page, "#card"), 8)) || (await rect(page, bar)).bottom <= 0).toBe(false);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("re-places itself when an edit grows the selection under it, and F2 on the selection enters it", async () => {
    const { page, errors } = await open("dark");
    await page.evaluate(() => { document.body.style.minHeight = "3000px"; });
    await page.locator("#card").evaluate(node => node.scrollIntoView({ block: "start" }));
    await page.evaluate(() => scrollBy(0, 40));
    await pick(page, "#card");
    await page.locator(field("font-size")).fill("90");
    await page.locator(field("font-size")).press("Enter");
    await frames(page);
    expect(overlaps(await rect(page, bar), grow(await rect(page, "#card"), 16))).toBe(false);
    // F2 on the focused selection frame focuses the bar's first field.
    await page.locator(field("border-radius")).press("Escape");
    await page.locator(".design-geometry__frame").focus();
    for (const key of ["F2"]) {
      await expect.poll(() => focused(page)).toContain("design-geometry__frame");
      await page.keyboard.press(key);
      await expect.poll(() => page.evaluate(() => [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-quickbar"))!.shadowRoot!.activeElement?.getAttribute("data-property"))).toBe("background-color");
      await page.keyboard.press("Escape");
    }
    expect(errors).toEqual([]);
    await page.close();
  });

  it("shows Open panel only while the inspector is folded", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    expect(await page.locator(".design-quickbar__open").isVisible()).toBe(false);
    await page.locator(".design-inspector__fold").click();
    expect(await page.locator(".design-quickbar__open").isVisible()).toBe(true);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("offers font size only on text and gap only on flex and grid", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#row");
    expect(await properties(page)).toEqual(["background-color", "border-radius", "font-size", "gap"]);
    await page.locator(field("gap")).focus();
    await page.keyboard.press("ArrowUp");
    expect(await page.locator("#row").evaluate(node => (node as HTMLElement).style.gap)).toBe("9px");
    await pick(page, "#swatch");
    expect(await properties(page)).toEqual(["background-color", "border-radius"]);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("tabs through its controls, Escape returns to the canvas, and Open panel brings back a slimmed inspector", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    // Slim the docked panel to its header; the quick bar still edits.
    await page.locator(".design-inspector__fold").click();
    expect(await page.locator(".design-inspector").getAttribute("data-folded")).toBe("");
    expect(await page.locator(".design-inspector__controls").isVisible()).toBe(false);
    await page.locator(field("background-color")).focus();
    const order: string[] = [];
    for (let step = 0; step < 4; step++) {
      await page.keyboard.press("Tab");
      order.push(await page.evaluate(() => {
        const host = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-quickbar"))!;
        const focused = host.shadowRoot!.activeElement as HTMLElement | null;
        return focused?.closest(".design-quickbar") ? focused.dataset.property ?? focused.textContent ?? "" : "outside";
      }));
    }
    expect(order.filter((name) => ["border-radius", "font-size", "Open panel", "outside"].includes(name))).toEqual(["border-radius", "font-size", "Open panel", "outside"]);
    await page.locator(field("border-radius")).focus();
    await page.keyboard.press("Escape");
    await expect.poll(() => focused(page)).toContain("design-quickbar|");
    await page.keyboard.press("Escape");
    await expect.poll(() => focused(page)).toContain("design-inspector__target");
    expect(await page.locator('.design-inspector[aria-hidden="false"]').count()).toBe(1);
    await page.getByRole("button", { name: "Open the full inspector" }).click();
    await page.locator(".design-inspector:not([data-folded]) .design-inspector__controls").waitFor();
    expect(errors).toEqual([]);
    await page.close();
  });

  it.each(["light", "dark"] as const)("follows the Comments theme on a %s page", async theme => {
    const { page, errors } = await open(theme);
    await pick(page, "#card");
    const background = await page.locator(bar).evaluate(node => getComputedStyle(node).backgroundColor);
    expect(background).toBe(theme === "light" ? "rgb(255, 255, 255)" : "rgb(13, 13, 13)");
    if (shots) await page.screenshot({ path: join(shots, `design-quickbar-1280-${theme}.png`) });
    expect(errors).toEqual([]);
    await page.close();
  });

  it("is the folded bottom sheet at 390x844, with the full inspector a tap or swipe up", async () => {
    const { page, errors } = await open("dark", { width: 390, height: 844 });
    await pick(page, "#card");
    const sheet = page.locator(".design-inspector");
    expect(await sheet.getAttribute("data-folded")).toBe("");
    expect(await page.locator(bar).getAttribute("data-mode")).toBe("sheet");
    expect(await page.locator(`.design-inspector > ${bar}`).isVisible()).toBe(true);
    const card = await rect(page, "#card"), box = await rect(page, ".design-inspector");
    expect(overlaps(card, box)).toBe(false);
    expect(box.bottom).toBeLessThanOrEqual(844);
    const row = await page.locator(bar).evaluate(node => [...new Set([...node.children].filter(child => child.getClientRects().length).map(child => Math.round(child.getBoundingClientRect().top)))].length);
    expect(row).toBe(1);
    // The heading's chevron is the one way up; the bar carries no second expand control.
    expect(await page.getByRole("button", { name: "Open the full inspector" }).isVisible()).toBe(false);
    if (shots) await page.screenshot({ path: join(shots, "design-quickbar-390.png") });
    await page.locator(field("border-radius")).focus();
    await page.keyboard.press("ArrowUp");
    expect(await page.locator("#card").evaluate(node => (node as HTMLElement).style.borderRadius)).toBe("11px");
    // A swipe up on the heading opens the full inspector; the fold button folds it again.
    const heading = await rect(page, ".design-inspector__target");
    await page.mouse.move(heading.left + 8, heading.top + heading.height / 2);
    await page.mouse.down();
    await page.mouse.move(heading.left + 8, heading.top - 60, { steps: 4 });
    await page.mouse.up();
    await page.locator(".design-inspector:not([data-folded]) .design-inspector__controls").waitFor();
    await page.locator(".design-inspector__fold").click();
    expect(await sheet.getAttribute("data-folded")).toBe("");
    await page.locator(".design-inspector__fold").click();
    await page.locator(".design-inspector:not([data-folded]) .design-inspector__controls").waitFor();
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps the bar inside the viewport and off the docked panel when it widens in place", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    const panel = await rect(page, ".design-inspector"), width = (await rect(page, bar)).width;
    // Park the selection so the bar just fits beside the panel; Open panel then widens it.
    await page.locator("#card").evaluate((node, left) => { (node as HTMLElement).style.marginLeft = `${left}px`; dispatchEvent(new Event("resize")); }, panel.left - width - 12 - 40);
    await frames(page);
    expect((await rect(page, bar)).right).toBeLessThanOrEqual(panel.left);
    await page.locator(".design-inspector__fold").click();
    await frames(page);
    const widened = await rect(page, bar);
    expect(widened.width).toBeGreaterThan(width + 20);
    expect(widened.right).toBeLessThanOrEqual((await rect(page, ".design-inspector")).left);
    expect(widened.left).toBeGreaterThanOrEqual(0);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps clear of the distance badge between the selection and a hovered element", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#swatch");
    await page.locator("#card").hover();
    await page.locator(".design-spacing__label[data-kind=measure]:not([hidden])").first().waitFor();
    await frames(page);
    const quick = await rect(page, bar);
    for (const badge of await page.locator(".design-spacing__label[data-kind=measure]:not([hidden])").all())
      expect(overlaps(quick, await badge.evaluate(node => node.getBoundingClientRect().toJSON()))).toBe(false);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("takes two Escapes: the first cancels an edit and lands on the bar, the second moves to the panel heading, never Close", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    const radius = page.locator(field("border-radius"));
    await radius.focus();
    await radius.fill("30");
    await page.keyboard.press("Escape");
    await expect.poll(() => radius.inputValue()).toBe("10");
    await expect.poll(() => focused(page)).toContain("design-quickbar|");
    await page.keyboard.press("Escape");
    await expect.poll(() => focused(page)).toContain("design-inspector__target");
    // Enter on the heading must not close Design mode.
    await page.keyboard.press("Enter");
    await frames(page);
    expect(await page.locator(".design-inspector").getAttribute("data-state")).not.toBe("closing");
    expect(await page.locator(bar).isVisible()).toBe(true);
    expect(await page.locator(".design-geometry__frame").getAttribute("aria-keyshortcuts")).toBe("F2");
    expect(errors).toEqual([]);
    await page.close();
  });

  it("leaves F2 to an input in the app", async () => {
    const { page, errors } = await open("dark");
    await page.evaluate(() => { const input = Object.assign(document.createElement("input"), { id: "app-input" }); document.querySelector("main")!.append(input); });
    await pick(page, "#card");
    await page.locator("#app-input").focus();
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("app-input");
    const prevented = await page.evaluate(() => new Promise<boolean>(done => {
      const input = document.getElementById("app-input")!;
      input.addEventListener("keydown", event => setTimeout(() => done(event.defaultPrevented)), { once: true });
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true, composed: true, cancelable: true }));
    }));
    expect(prevented).toBe(false);
    expect(await focused(page)).not.toContain("design-quickbar");
    expect(errors).toEqual([]);
    await page.close();
  });

  it("holds still while hovering neighbours, and never sits on a ruler guide or distance badge", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    const before = await rect(page, bar);
    await page.locator("#row > span").first().hover();
    await frames(page);
    await frames(page);
    expect(await rect(page, bar)).toEqual(before);
    for (const target of ["#swatch", "#row > span", "#card"]) {
      await pick(page, "#swatch");
      await page.locator(target).first().hover();
      await frames(page);
      await frames(page);
      const quick = await rect(page, bar);
      const rulers = await page.locator(".design-spacing__line, .design-spacing__label").evaluateAll(nodes =>
        nodes.map(node => node.getBoundingClientRect().toJSON()).filter(box => box.width || box.height));
      for (const box of rulers) expect(overlaps(quick, box), `${target} ${JSON.stringify(box)}`).toBe(false);
    }
    expect(errors).toEqual([]);
    await page.close();
  });

  it("cancels a fold in flight and never leaves the panel clipped", async () => {
    const { page, errors } = await open("dark", { width: 1280, height: 800 }, "no-preference");
    await pick(page, "#card");
    const overflow = () => page.locator(".design-inspector").evaluate(node => (node as HTMLElement).style.overflow);
    await page.locator(".design-inspector__fold").dblclick();
    await expect.poll(() => page.locator(".design-inspector").evaluate(node => node.getAnimations().length)).toBeLessThanOrEqual(1);
    await expect.poll(overflow).toBe("");
    expect(await page.locator(".design-inspector").getAttribute("data-folded")).toBeNull();
    expect(errors).toEqual([]);
    await page.close();
  });

  it("gives the sheet's fold, close and back buttons 44px touch targets on a phone", async () => {
    const { page, errors } = await open("dark", { width: 390, height: 844 }, "reduce", true);
    await pick(page, "#card");
    for (const name of ["fold", "close", "back"]) {
      const box = await rect(page, `.design-inspector__${name}`);
      if (box.width) { expect(box.width).toBeGreaterThanOrEqual(44); expect(box.height).toBeGreaterThanOrEqual(44); }
    }
    expect((await rect(page, ".design-inspector__fold")).width).toBeGreaterThanOrEqual(44);
    expect(errors).toEqual([]);
    await page.close();
  });
});
