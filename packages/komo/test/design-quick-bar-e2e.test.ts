import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Locator, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expandSheet, openDesign, waitForDesign, waitForInspector } from "./design-e2e";

// The quick bar holds the most-used fields beside the selection: never over it or its handles,
// still while edits resize it, moving with scrolls by translate alone, dark like the inspector on any page, and
// available on phones before the inspector sheet opens.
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

// A heading right above a paragraph, as on a real page: the bar's usual slot above the paragraph is over the heading.
const crowded = html.replace(/<main>.*<\/main>/s, `<main><h2 id="head" style="margin:0 0 8px;font-size:24px">Revenue insights for every team</h2><p id="para" style="margin:0;width:300px">Track recurring revenue across every workspace.</p></main>`);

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
      const focus=query.has('focus')?{pageRoot:document.querySelector('main'),sidebar:'background',frame:{mode:'iframe',defaultMode:'transform'},shortcuts:{design:'Shift+D',comments:'Shift+L'}}:{};
      window.palette=initPalette({endpoint:location.origin,project:'quick-bar',repo:'example/review',branch:'fixture',restoreOpen:false,autoHideDrawer:false,pollInterval:60000,design:{},...focus});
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
    if (path === "/crowded") {
      response.setHeader("content-type", "text/html");
      response.end(crowded);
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
// A badge on the bar dims it; it never moves the bar, and its fields stay clickable (the click in the test below).
const dimmed = (page: Page) => page.locator(bar).evaluate(node => {
  // Its contents fade over a solid backing, so the page never shows through the bar itself.
  return node.hasAttribute("data-faded") && getComputedStyle(node).opacity === "1" && Number(getComputedStyle(node.firstElementChild!).opacity) < 1;
});
/** WCAG contrast of each quick field's text against what sits behind it (field fill over the bar or sheet). */
const contrasts = (page: Page) => page.locator(`${bar} input`).evaluateAll(inputs => inputs.filter(input => input.getClientRects().length).map(input => {
  const parse = (value: string) => (value.match(/[\d.]+/g) ?? []).map(Number);
  const layers: number[][] = [];
  for (let node: Element | null = input; node; node = node.parentElement) {
    const [r, g, b, a = 1] = parse(getComputedStyle(node).backgroundColor);
    if (a > 0) layers.unshift([r, g, b, a]);
    if (a === 1) break;
  }
  const back = layers.reduce((under, [r, g, b, a]) => [r * a + under[0] * (1 - a), g * a + under[1] * (1 - a), b * a + under[2] * (1 - a)], [255, 255, 255]);
  const lum = ([r, g, b]: number[]) => [r, g, b].map(v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
  const [l1, l2] = [lum(parse(getComputedStyle(input).color)), lum(back)].sort((a, b) => b - a);
  return (l1 + .05) / (l2 + .05);
}));
const grow = (box: Box, by: number): Box => ({ ...box, left: box.left - by, top: box.top - by, right: box.right + by, bottom: box.bottom + by });

/** Rests the pointer on a control so the floating bar takes presses (it lets them through to the page until then). */
async function rest(page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => page.locator(bar).evaluate(node => node.hasAttribute("data-armed"))).toBe(true);
}

async function pick(page: Page, selector: string) {
  await page.locator(selector).click();
  await page.locator(`${bar}:not([hidden]) [data-property="border-radius"]`).waitFor();
  await frames(page);
}

describe.skipIf(!chrome)("Design quick bar", () => {
  it("keeps off the neighbouring heading and comment pins, taking another slot when its usual one is covered", async () => {
    const { page, errors } = await open("light");
    await page.goto(`${origin}/crowded?theme=light`);
    await page.waitForFunction(() => !!(window as any).palette);
    await openDesign(page);
    await page.locator("#para").click();
    await page.locator(`${bar}:not([hidden]) [data-property="border-radius"]`).waitFor();
    await frames(page);
    const para = await rect(page, "#para"), head = await rect(page, "#head");
    let placed = await rect(page, bar);
    expect(overlaps(placed, head)).toBe(false);
    // A pin on the bar's usual slot above the paragraph (and the heading's own line) moves it the same way.
    await page.reload();
    await page.waitForFunction(() => !!(window as any).palette);
    await openDesign(page);
    await page.evaluate(({ left, top }) => {
      const host = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-quickbar"))!;
      const pin = Object.assign(document.createElement("div"), { className: "pin" });
      pin.style.cssText = `position:fixed;width:34px;height:34px;left:${left}px;top:${top}px`;
      host.shadowRoot!.append(pin);
    }, { left: para.left + 10, top: para.top - 66 });
    await page.locator("#para").click();
    await page.locator(`${bar}:not([hidden]) [data-property="border-radius"]`).waitFor();
    await frames(page);
    placed = await rect(page, bar);
    const pin = await page.evaluate(() => {
      const host = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-quickbar"))!;
      return host.shadowRoot!.querySelector(".pin")!.getBoundingClientRect().toJSON();
    });
    expect(overlaps(placed, pin)).toBe(false);
    expect(overlaps(placed, head)).toBe(false);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("sits clear of the selection, its handles and the docked inspector, and holds still while edits resize it", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    expect(await page.locator(bar).getAttribute("role")).toBe("group");
    expect(await properties(page)).toEqual(["background-color", "border-radius", "font-size"]);
    const card = await rect(page, "#card"), quick = await rect(page, bar), panel = await rect(page, ".design-inspector");
    // Past the reach of the selection's handles and readouts, above or below it.
    expect(quick.bottom <= card.top - 16 || quick.top >= card.bottom + 16).toBe(true);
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
    // The bar holds still unless the card grew into it; then it steps clear.
    expect(overlaps(await rect(page, bar), grow(await rect(page, "#card"), 16))).toBe(false);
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
    await frames(page);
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

  it.each([false, true])("captures the first canvas pick while Design is loading (phone: %s)", async phone => {
    const page = await browser.newPage(phone
      ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
      : { viewport: { width: 1280, height: 800 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    let release!: () => void;
    const editor = new Promise<void>(resolve => { release = resolve; });
    try {
      await page.route("**/design-mode-*.js", async route => {
        await editor;
        await route.continue();
      });
      await page.goto(origin + "/?focus");
      const card = page.locator("#card");
      await card.evaluate(node => node.addEventListener("click", () => { node.setAttribute("data-clicked", ""); }));
      await page.keyboard.press("Shift+D");
      await page.getByRole("button", { name: "Exit design mode", exact: true }).waitFor();
      expect(await page.locator(".design-inspector").count()).toBe(0);
      if (phone) await card.tap();
      else await card.click();
      expect(await card.getAttribute("data-clicked")).toBeNull();
      release();
      await waitForDesign(page);
      await expect.poll(() => page.locator(".design-inspector__target").textContent()).toContain("#card");
      expect(await page.locator(".design-inspector").isVisible()).toBe(false);
      expect(errors).toEqual([]);
    } finally {
      release();
      await page.close();
    }
  });

  it.each([false, true])("enters on the canvas and keeps the previous Review list state (Focus configuration: %s)", async focus => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    try {
      await page.goto(origin + (focus ? "/?focus" : "/"));
      const layout = () => rect(page, "main");
      const baseline = await layout();
      const entry = page.getByRole("button", { name: "Design mode", exact: true });
      const exit = page.getByRole("button", { name: "Exit design mode", exact: true });
      const panel = page.locator(".design-inspector");
      if (focus) {
        await page.keyboard.press("d");
        expect(await exit.isVisible()).toBe(false);
        await page.keyboard.press("Shift+D");
      } else await entry.click();
      await waitForDesign(page);
      expect(await layout()).toEqual(baseline);
      expect(await panel.isVisible()).toBe(false);
      await page.locator("#card").hover();
      await page.locator('.design-outline[data-kind="hover"]:visible').waitFor();
      await pick(page, "#card");
      expect(await layout()).toEqual(baseline);
      await page.keyboard.press("F2");
      await expect.poll(() => focused(page)).toContain("background-color");
      await page.getByRole("button", { name: "Open the full inspector" }).focus();
      await page.keyboard.press("Enter");
      await panel.waitFor();
      if (focus) await expect.poll(() => page.locator(".frame-scale").textContent()).toBe("100%");
      await panel.getByRole("button", { name: "Close inspector" }).click();
      expect(await panel.isVisible()).toBe(false);
      expect(await layout()).toEqual(baseline);
      expect(await panel.locator(".design-inspector__target").textContent()).toContain("#card");
      await exit.click();
      expect(await page.getByRole("button", { name: "All comments", exact: true }).isVisible()).toBe(true);
      await page.getByRole("button", { name: "All comments", exact: true }).click();
      await entry.click();
      expect(await layout()).toEqual(baseline);
      await exit.click();
      expect(await page.getByRole("button", { name: "Close comments panel", exact: true }).isVisible()).toBe(true);
    } finally { await page.close(); }
  });

  it.each([
    { focus: false, width: 1280, height: 800 },
    { focus: true, width: 1280, height: 800 },
    { focus: false, width: 820, height: 480 },
    { focus: true, width: 820, height: 480 },
  ])("keeps the toolbar and inspector footer clickable at $width × $height (Focus: $focus)", async ({ focus, width, height }) => {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
    try {
      await page.goto(origin + (focus ? "/?focus" : "/"));
      await page.getByRole("button", { name: "Design mode", exact: true }).click();
      await waitForDesign(page);
      await page.locator("#card").click();
      await waitForInspector(page);
      const panel = page.getByRole("dialog", { name: "Design mode inspector" });
      const radius = panel.locator('[data-property="border-radius"]');
      await radius.fill("18");
      await radius.press("Enter");
      for (const name of ["Before", "After", "Undo", "Comment"]) {
        await panel.getByRole("button", { name, exact: true }).click({ trial: true });
      }
      await page.getByRole("button", { name: "Add comment", exact: true }).click({ trial: true });
      if (shots) await page.screenshot({ path: join(shots, `inspector-footer-${focus ? "focus" : "ordinary"}-${width}.png`) });
    } finally { await page.close(); }
  });

  it("shows the quick bar inspector control while the inspector is closed", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    expect(await page.locator(".design-quickbar__open").isVisible()).toBe(false);
    await page.locator(".design-inspector__close").click();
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

  it("tabs through its controls, Escape returns to the selection, and Inspector opens the full panel", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    await page.locator(".design-inspector__close").click();
    expect(await page.locator(".design-inspector").getAttribute("aria-hidden")).toBe("true");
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
    expect(order.filter((name) => ["border-radius", "font-size", "Inspector", "outside"].includes(name))).toEqual(["border-radius", "font-size", "Inspector", "outside"]);
    await page.locator(field("border-radius")).focus();
    await page.keyboard.press("Escape");
    await expect.poll(() => focused(page)).toContain("border-radius");
    await page.keyboard.press("Escape");
    await expect.poll(() => focused(page)).toContain("design-quickbar|");
    await page.keyboard.press("Escape");
    await expect.poll(() => focused(page)).toContain("design-geometry__frame");
    expect(await page.locator('.design-inspector[aria-hidden="false"]').count()).toBe(0);
    await rest(page, page.getByRole("button", { name: "Open the full inspector" }));
    await page.getByRole("button", { name: "Open the full inspector" }).click();
    await page.locator(".design-inspector__controls").waitFor();
    expect(errors).toEqual([]);
    await page.close();
  });

  it.each(["shift-tab", "focus"] as const)("steps Escape from a quick bar field: cancel in place, then the bar, then the heading, never the page (%s)", async how => {
    const { page, errors } = await open("dark", undefined, "no-preference");
    await page.evaluate(() => document.querySelector("#row")!.insertAdjacentHTML("afterend", '<button id="cta" style="margin-top:40px">New report</button>'));
    await pick(page, "#cta");
    const last = page.locator(field("font-size"));
    if (how === "focus") await last.focus();
    else {
      await page.locator('.design-inspector [data-property="width"]').first().focus();
      await page.keyboard.press("Shift+Tab");
    }
    await expect.poll(() => focused(page)).toContain("font-size");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    expect(await focused(page)).toContain("font-size");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    expect(await focused(page)).toContain("design-quickbar|");
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
    await page.keyboard.press("Escape");
    await expect.poll(() => focused(page)).toContain("design-inspector__target");
    expect(await page.locator('.design-inspector[aria-hidden="false"]').count()).toBe(1);
    expect(errors).toEqual([]);
    await page.close();
  });

  it.each([["phone", { width: 390, height: 844 }, true], ["desktop", { width: 1280, height: 800 }, false]] as const)("keeps focus on the toolbar when Escape is pressed again after Design mode closes (%s)", async (_name, viewport, touch) => {
    const page = await browser.newPage({ viewport, reducedMotion: "no-preference", ...(touch ? { hasTouch: true, isMobile: true } : {}) });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${origin}/?theme=dark`);
    await page.waitForFunction(() => !!(window as any).palette);
    if (touch) await page.getByRole("button", { name: "Design mode" }).tap();
    else await openDesign(page);
    await waitForDesign(page);
    await page.locator("#card")[touch ? "tap" : "click"]();
    await page.locator(`${bar}:not([hidden]) [data-property="border-radius"]`).waitFor();
    await frames(page);
    if (touch) await waitForInspector(page);
    await page.waitForTimeout(400);
    const toolbar = () => page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-quickbar"))!.shadowRoot!;
      const node = root.activeElement;
      return node?.closest(".toolbar") ? true : `${node?.localName}.${node?.className} ${document.activeElement?.localName} hidden=${root.querySelector(".design-inspector")?.getAttribute("aria-hidden")} btn=${(() => { const b = root.querySelector<HTMLElement>('[aria-label="Design mode"]'); return b ? `${b.getClientRects().length} ${b.closest(".toolbar") ? "in" : "out"} ${b.parentElement?.className}` : "none"; })()}`;
    });
    await page.locator('.design-inspector__controls [data-property="width"]').first().focus();
    await page.keyboard.press("Shift+Tab");
    // Desktop steps out through the quick bar and the heading first; the last press closes Design mode.
    for (let press = 0; press < 4 && await page.locator(".design-inspector").getAttribute("aria-hidden") !== "true"; press++) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
    }
    // Design mode is closed and the toolbar's Design button holds focus, through each further Escape.
    expect(await page.locator(".design-inspector").getAttribute("aria-hidden")).toBe("true");
    for (let press = 0; press < 3; press++) {
      await expect.poll(toolbar, { message: `after ${press} extra Escapes` }).toBe(true);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
    }
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
    expect(errors).toEqual([]);
    await page.close();
  }, 40000);

  it("moves a pin sideways off the selection's corner handle, never up into the quick bar", async () => {
    const { page, errors } = await open("dark");
    await page.locator("#card").evaluate(node => node.scrollIntoView({ block: "start" }));
    const spot = await rect(page, "#card");
    // Rendering clears the fixture's stand-in pins, so each read puts it back.
    const pinBox = () => page.evaluate(({ x, y }) => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-quickbar"))!.shadowRoot!;
      let pin = root.querySelector<HTMLElement>(".test-pin");
      if (!pin) {
        pin = document.createElement("button");
        pin.className = "pin test-pin";
        Object.assign(pin.style, { left: `${x}px`, top: `${y}px` });
        root.querySelector(".pins")!.append(pin);
      }
      return pin.getBoundingClientRect().toJSON();
    }, { x: spot.left, y: spot.top });
    const resting = await pinBox();
    await pick(page, "#card");
    await page.locator(".design-geometry[data-on]").waitFor({ state: "attached" });
    // Sideways either way: the left is taken when it fits on screen, the right when it would not.
    // Rendering can clear the stand-in between reads, and a fresh one sits un-nudged at its start until the next pass,
    // so judge one read that is already settled instead of reading the left and the top separately.
    const settled = (box: { left: number; top: number }) => box.left !== resting.left && box.top === (resting.top < 0 ? 4 : resting.top);
    let moved = resting;
    await expect.poll(async () => settled(moved = await pinBox())).toBe(true);
    const handle = await rect(page, '.design-geometry__handle[data-handle="nw"]');
    // Kept on screen: a pin resting above the viewport comes down, and never goes up.
    expect(moved.left).toBeGreaterThanOrEqual(0);
    expect(overlaps(moved, handle)).toBe(false);
    expect(overlaps(moved, await rect(page, bar))).toBe(false);
    // Back in place once the selection ends.
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect.poll(async () => (await pinBox()).left).toBe(resting.left);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("catches taps in the gaps between quick bar fields", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    await page.locator(field("border-radius")).focus();
    const gap = await page.locator(`${bar} [data-field-property]`).evaluateAll(nodes => {
      const [a, b] = nodes.filter(node => node.getClientRects().length).map(node => node.getBoundingClientRect());
      return { x: (a.right + b.left) / 2, y: (a.top + a.bottom) / 2 };
    });
    const hit = await page.evaluate(({ x, y }) => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-quickbar"))!.shadowRoot!;
      return root.elementFromPoint(x, y)?.className;
    }, gap);
    expect(hit).toBe("design-quickbar");
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps the phone sheet's controls clear of its sticky footer", async () => {
    const { page, errors } = await open("dark", { width: 390, height: 844 }, "reduce", true);
    await pick(page, "#card");
    await expandSheet(page);
    const footer = await rect(page, ".design-inspector__bar");
    expect(await page.locator(".design-inspector__controls").evaluate(node => parseFloat(getComputedStyle(node).scrollPaddingBottom))).toBeCloseTo(footer.height, 0);
    const last = page.locator(".design-inspector__controls :is(input,button,select):visible").last();
    await last.focus();
    await frames(page);
    expect((await last.evaluate(node => node.getBoundingClientRect().bottom))).toBeLessThanOrEqual(footer.top + 1);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("draws no focus ring when opening the inspector moves focus to its heading", async () => {
    const { page, errors } = await open("dark");
    const ring = await page.locator(".design-inspector__heading").evaluate(node => {
      const root = node.getRootNode() as ShadowRoot;
      return { focused: root.activeElement === node, outline: getComputedStyle(node).outlineStyle };
    });
    expect(ring).toEqual({ focused: true, outline: "none" });
    expect(errors).toEqual([]);
    await page.close();
  });

  it("tabs on into the inspector and Shift+Tabs back to the selection; focus never drops to the page", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    const where = () => page.evaluate(() => {
      const host = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-quickbar"))!;
      const node = host.shadowRoot!.activeElement as HTMLElement | null;
      if (!node) return document.activeElement === document.body ? "body" : "page";
      return node.closest(".design-quickbar") ? "bar" : node.closest(".design-inspector__controls") ? "controls"
        : node.matches(".design-geometry__frame") ? "frame" : node.closest(".design-inspector__heading") ? "heading" : "other";
    });
    const selected = () => page.locator(".design-inspector__target").textContent();
    const before = await selected();
    // The fill's picker is the bar's first stop; Shift+Tab from it leaves for the selection.
    await page.locator(field("background-color")).focus();
    await page.keyboard.press("Shift+Tab");
    expect(await page.evaluate(() => [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-quickbar"))!.shadowRoot!.activeElement?.getAttribute("type"))).toBe("color");
    await page.keyboard.press("Shift+Tab");
    expect(["frame", "heading"]).toContain(await where());
    expect(await selected()).toBe(before);
    await page.locator(`${bar} [data-property]`).last().focus();
    for (let step = 0; step < 6 && await where() === "bar"; step++) await page.keyboard.press("Tab");
    expect(await where()).toBe("controls");
    expect(await selected()).toBe(before);
    // Shift+Tab from that first inspector field comes back to the bar's last stop.
    await page.keyboard.press("Shift+Tab");
    expect(await where()).toBe("bar");
    // Polled, so a late redraw of the bar under load settles; a miss names both elements.
    await expect.poll(() => page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-quickbar"))!.shadowRoot!;
      const stops = [...root.querySelectorAll<HTMLElement>(".design-quickbar :is(input,button,select,[tabindex]:not([tabindex='-1'])):not(:disabled)")].filter(node => node.getClientRects().length);
      const name = (node: Element | null | undefined) => node ? `${node.localName}.${node.className}[${node.getAttribute("aria-label") ?? node.getAttribute("data-property") ?? ""}]` : "none";
      return root.activeElement === stops.at(-1) || `${name(root.activeElement)} vs ${stops.map(name).join(" | ")}`;
    }), { timeout: 2000 }).toBe(true);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("Shift+Tabs from Width, the first inspector field, to the quick bar, or to the selection with the bar hidden", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    const width = page.locator('.design-inspector__controls [data-property="width"]');
    const where = () => page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-quickbar"))!.shadowRoot!;
      const node = root.activeElement as HTMLElement | null;
      if (!node) return document.activeElement === document.body ? "body" : "page";
      return node.closest(".design-quickbar:not([hidden])") ? "bar" : node.matches(".design-geometry__frame") ? "frame" : node.dataset.property ?? "other";
    });
    // Clicked straight into Width, the bar stays up as focus moves back into it.
    await width.click();
    expect(await where()).toBe("width");
    await page.keyboard.press("Shift+Tab");
    await expect.poll(where).toBe("bar");
    await page.waitForTimeout(100);
    expect(await where()).toBe("bar");
    // With the bar hidden, Shift+Tab goes to the selection's outline, never the page.
    await width.focus();
    // Any redraw places the bar again and shows it, so it is hidden just before the key reaches the inspector.
    await page.locator(bar).evaluate(node => {
      const hide = (event: KeyboardEvent) => { if (event.key === "Tab") { (node as HTMLElement).hidden = true; removeEventListener("keydown", hide, true); } };
      addEventListener("keydown", hide, true);
    });
    await page.keyboard.press("Shift+Tab");
    await expect.poll(where).toBe("frame");
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps the selection outlined while a panel field takes focus, and Enter or Escape there lands on the selection frame", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    const outlined = () => page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-quickbar"))!.shadowRoot!;
      return [...root.querySelectorAll<HTMLElement>(".design-outline:not([data-kind=hover])")].some(node => !node.hidden && node.getClientRects().length > 0);
    });
    const active = () => page.evaluate(() => [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-quickbar"))!.shadowRoot!.activeElement?.className ?? "page");
    expect(await outlined()).toBe(true);
    const input = page.locator('.design-inspector [data-property="border-radius"]').first();
    await input.click();
    await frames(page);
    expect(await outlined()).toBe(true);
    await input.fill("7px");
    expect(await outlined()).toBe(true);
    await input.press("Enter");
    await expect.poll(active).toContain("design-geometry__frame");
    await input.click();
    await input.fill("9px");
    await input.press("Escape");
    await expect.poll(active).toContain("design-geometry__frame");
    expect(await outlined()).toBe(true);
    expect(errors).toEqual([]);
    await page.close();
  });

  it.each(["light", "dark"] as const)("matches the inspector's dark chrome on a %s page, with readable fields", async theme => {
    const { page, errors } = await open(theme);
    await pick(page, "#card");
    const background = await page.locator(bar).evaluate(node => getComputedStyle(node).backgroundColor);
    expect(background).toBe(await page.locator(".design-inspector").evaluate(node => getComputedStyle(node).backgroundColor));
    expect(background).toBe("rgb(13, 13, 13)");
    for (const ratio of await contrasts(page)) expect(ratio).toBeGreaterThanOrEqual(4.5);
    if (shots) await page.screenshot({ path: join(shots, `design-quickbar-1280-${theme}.png`) });
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps the floating quick fields readable on a light page at 390x844", async () => {
    const { page, errors } = await open("light", { width: 390, height: 844 }, "reduce", true);
    await pick(page, "#card");
    const ratios = await contrasts(page);
    expect(ratios.length).toBeGreaterThanOrEqual(3);
    for (const ratio of ratios) expect(ratio).toBeGreaterThanOrEqual(4.5);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("on a phone, a tap draws no measuring guides or desktop drag hint, and comment pins stay under the sheet", async () => {
    const { page, errors } = await open("dark", { width: 390, height: 844 }, "reduce", true);
    await page.locator("#card").tap();
    await page.locator(`${bar}:not([hidden]) [data-property="border-radius"]`).waitFor();
    await frames(page);
    await frames(page);
    const state = await page.evaluate(() => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-quickbar"))!.shadowRoot!;
      const shown = (selector: string) => [...root.querySelectorAll<HTMLElement>(selector)].filter(node => !node.hidden && node.getClientRects().length);
      return {
        guides: shown(".design-spacing__label[data-kind=measure], .design-spacing__line").length,
        hint: root.querySelector(".design-geometry-note")?.textContent ?? "",
        pins: getComputedStyle(root.querySelector(".pins")!).zIndex,
      };
    });
    expect(state.guides).toBe(0);
    expect(state.hint).not.toContain("Drag to reorder");
    expect(state.pins).toBe("0");
    expect(errors).toEqual([]);
    await page.close();
  });

  it("stays reachable while dimmed: hover or focus brings it back, and its fields still take clicks", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    await page.mouse.move(4, 790);
    await page.locator(bar).evaluate(node => node.setAttribute("data-faded", ""));
    await expect.poll(() => dimmed(page)).toBe(true);
    await rest(page, page.locator(field("border-radius")));
    await page.locator(field("border-radius")).click();
    expect(await focused(page)).toContain("|border-radius");
    await expect.poll(() => page.locator(bar).evaluate(node => getComputedStyle(node).opacity)).toBe("1");
    expect(errors).toEqual([]);
    await page.close();
  });

  it("ignores thin guides: the bar neither moves nor dims for them, and it takes presses only once the pointer rests on it", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    const before = await rect(page, bar);
    await frames(page);
    await frames(page);
    expect(await rect(page, bar)).toEqual(before);
    for (const target of ["#row > span:first-child", "#swatch"]) {
      await page.locator(target).hover();
      await frames(page);
      await frames(page);
      expect(await rect(page, bar), target).toEqual(before);
    }
    await page.mouse.move(4, 790);
    await frames(page);
    expect(await page.locator(bar).evaluate(node => node.hasAttribute("data-faded"))).toBe(false);
    // Resting the pointer on a bar field engages the bar; leaving it lets presses through again.
    const box = await rect(page, field("border-radius"));
    const at = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    await page.mouse.move(at.x, at.y);
    await expect.poll(() => page.locator(bar).evaluate(node => node.hasAttribute("data-armed"))).toBe(true);
    await page.mouse.move(4, 790);
    await expect.poll(() => page.locator(bar).evaluate(node => node.hasAttribute("data-armed"))).toBe(false);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("selects and edits on the phone canvas, then opens and closes the inspector sheet on request", async () => {
    const { page, errors } = await open("dark", { width: 390, height: 844 }, "reduce", true);
    await page.locator("#card").tap();
    const sheet = page.locator(".design-inspector");
    const openInspector = page.getByRole("button", { name: "Open the full inspector" });
    await openInspector.waitFor();
    expect(await sheet.isVisible()).toBe(false);
    const card = await rect(page, "#card"), box = await rect(page, bar);
    expect(overlaps(card, box)).toBe(false);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(390);
    expect((await rect(page, ".design-quickbar__open")).height).toBeGreaterThanOrEqual(44);
    if (shots) await page.screenshot({ path: join(shots, "design-quickbar-390.png") });
    await page.locator(field("border-radius")).focus();
    await page.keyboard.press("ArrowUp");
    expect(await page.locator("#card").evaluate(node => (node as HTMLElement).style.borderRadius)).toBe("11px");
    await openInspector.tap();
    await sheet.waitFor();
    expect(await page.locator(bar).isVisible()).toBe(false);
    await page.locator(".design-inspector__close").tap();
    await openInspector.waitFor();
    expect(await sheet.isVisible()).toBe(false);
    expect(await page.getByRole("button", { name: "Exit design mode" }).isVisible()).toBe(true);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps the bar inside the viewport when closing the panel gives it room to widen", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    const panel = await rect(page, ".design-inspector"), width = (await rect(page, bar)).width;
    // Park the selection so the bar just fits beside the panel; Open panel then widens it.
    await page.locator("#card").evaluate((node, left) => { (node as HTMLElement).style.marginLeft = `${left}px`; dispatchEvent(new Event("resize")); }, panel.left - width - 12 - 40);
    await frames(page);
    expect((await rect(page, bar)).right).toBeLessThanOrEqual(panel.left);
    await page.locator(".design-inspector__close").click();
    await frames(page);
    const widened = await rect(page, bar);
    expect(widened.width).toBeGreaterThan(width + 20);
    expect(widened.right).toBeLessThanOrEqual(1280);
    expect(widened.left).toBeGreaterThanOrEqual(0);
    expect(errors).toEqual([]);
    await page.close();
  });

  // The distance badges to a hovered element come and go with the pointer, so the bar neither moves nor dims for them.
  it("neither moves nor dims for the distance badge between the selection and a hovered element", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#swatch");
    const before = await rect(page, bar);
    await page.locator("#card").hover();
    await page.locator(".design-spacing__label[data-kind=measure]:not([hidden])").first().waitFor();
    await frames(page);
    expect(await rect(page, bar)).toEqual(before);
    expect(await dimmed(page)).toBe(false);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("takes three Escapes: cancel the edit in the field, move to the bar, then the panel heading, never Close", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    const radius = page.locator(field("border-radius"));
    await radius.focus();
    await radius.fill("30");
    await page.keyboard.press("Escape");
    await expect.poll(() => radius.inputValue()).toBe("10");
    expect(await focused(page)).toContain("border-radius");
    await page.keyboard.press("Escape");
    await expect.poll(() => focused(page)).toContain("design-quickbar|");
    await page.keyboard.press("Escape");
    await expect.poll(() => focused(page)).toContain("design-inspector__target");
    // Enter on the heading must not close Design mode.
    await page.keyboard.press("Enter");
    await frames(page);
    expect(await page.locator(".design-inspector").getAttribute("data-state")).not.toBe("closing");
    expect(await page.locator(bar).isVisible()).toBe(true);
    expect(await page.locator(".design-geometry__frame").getAttribute("aria-keyshortcuts")).toBe("F2");
    expect(await page.locator(".design-geometry__frame").getAttribute("aria-description")).toContain("F2");
    expect(await page.locator(`${bar} .design-quickbar__key`).isVisible()).toBe(true);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("holds Design mode through three quick Escapes from a field", async () => {
    const { page, errors } = await open("dark");
    expect(await focused(page)).toContain("design-inspector__heading");
    await pick(page, "#card");
    const radius = page.locator(field("border-radius"));
    await radius.focus();
    await radius.fill("30");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(30);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(30);
    await page.keyboard.press("Escape");
    await frames(page);
    expect(await page.locator(".design-inspector").getAttribute("data-state")).not.toBe("closing");
    expect(await page.locator(bar).isVisible()).toBe(true);
    expect(await focused(page)).toMatch(/design-quickbar|design-inspector__(heading|target)/);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("takes an aimed press right after a fast entry, and any click selects the field's value", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    const radius = page.locator(field("border-radius")), box = (await radius.boundingBox())!;
    const selected = () => radius.evaluate(node => { const input = node as HTMLInputElement; return input.selectionStart === 0 && input.selectionEnd === input.value.length; });
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(25);
    await page.mouse.down();
    await page.mouse.up();
    await expect.poll(() => focused(page)).toContain("|border-radius");
    expect(await selected()).toBe(true);
    await page.locator(field("font-size")).click();
    await radius.click();
    expect(await selected()).toBe(true);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("reverts an invalid fill on Enter and shows a clear fill as a checkerboard", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    const fill = page.locator(field("background-color"));
    const swatch = page.locator(`${bar} [data-field-property="background-color"] input[type="color"]`);
    const before = await fill.inputValue();
    await fill.fill("not a colour");
    await page.keyboard.press("Enter");
    await expect.poll(() => fill.inputValue()).toBe(before);
    expect(await swatch.getAttribute("data-clear")).toBeNull();
    await fill.fill("transparent");
    await page.keyboard.press("Enter");
    await expect.poll(() => swatch.getAttribute("data-clear")).toBe("");
    if (shots) await page.locator(bar).screenshot({ path: join(shots, "quick-bar-clear-fill.png") });
    expect(errors).toEqual([]);
    await page.close();
  });

  it("paints above comment pins", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    await rest(page, page.locator(field("border-radius")));
    const hit = await page.locator(field("border-radius")).evaluate(node => {
      const root = node.getRootNode() as ShadowRoot, box = node.getBoundingClientRect();
      const pin = document.createElement("button");
      pin.className = "pin";
      Object.assign(pin.style, { left: `${box.left}px`, top: `${box.top}px` });
      root.querySelector(".pins")!.append(pin);
      const top = root.elementFromPoint(box.left + 4, box.top + 4);
      pin.remove();
      return !!top?.closest(".design-quickbar");
    });
    expect(hit).toBe(true);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("gives the element's own name the phone heading", async () => {
    const { page, errors } = await open("light", { width: 390, height: 844 }, "reduce", true);
    await pick(page, "#row > span:first-child");
    await expandSheet(page);
    expect(await page.locator(".design-inspector__parent").evaluate(node => getComputedStyle(node).display)).toBe("none");
    const title = page.locator(".design-inspector__target");
    expect(await title.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    if (shots) await page.screenshot({ path: join(shots, "quick-bar-phone-heading.png") });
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

  it("holds still while hovering neighbours, dimming only under the selection's own badges", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#row > span:first-child");
    const before = await rect(page, bar);
    for (const target of ["#swatch", "#card", "#row > span:last-child", "#swatch"]) {
      await page.locator(target).hover();
      await frames(page);
      await frames(page);
      expect(await rect(page, bar), target).toEqual(before);
      const quick = await rect(page, bar);
      const rulers = await page.locator(".design-spacing__label:not([data-kind=measure])").evaluateAll(nodes =>
        nodes.map(node => node.getBoundingClientRect().toJSON()).filter(box => box.width || box.height));
      if (rulers.some(box => overlaps(quick, box))) expect(await dimmed(page), target).toBe(true);
    }
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps Escape from the host page: three presses in a field reach no window listener", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    await page.evaluate(() => {
      (window as any).escapes = 0;
      const count = (event: KeyboardEvent) => { if (event.key === "Escape") (window as any).escapes++; };
      window.addEventListener("keydown", count);
      window.addEventListener("keydown", count, true);
      document.addEventListener("keydown", count, true);
      document.addEventListener("keydown", count);
    });
    await page.locator(field("border-radius")).focus();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect.poll(() => focused(page)).toContain("design-quickbar|");
    await page.keyboard.press("Escape");
    await frames(page);
    expect(await page.evaluate(() => (window as any).escapes)).toBe(0);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("restores the field's width when Escape reverts its value", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    const radius = page.locator(field("border-radius"));
    const before = (await rect(page, bar)).width;
    await radius.focus();
    await radius.fill("3000");
    await page.keyboard.press("Escape");
    await frames(page);
    await expect.poll(async () => (await rect(page, bar)).width, ).toBe(before);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps the fields visible when the selection changes after the first upgrade", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    await frames(page);
    await page.locator("#swatch").click();
    expect(await page.locator(bar).evaluate(node => node.hasAttribute("data-upgrading"))).toBe(false);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("can reopen the inspector during its closing transition", async () => {
    const { page, errors } = await open("dark", { width: 1280, height: 800 }, "no-preference");
    await pick(page, "#card");
    await page.locator(".design-inspector__close").click();
    await page.getByRole("button", { name: "Open inspector", exact: true }).click();
    await expect.poll(() => page.locator(".design-inspector").getAttribute("data-state")).toBe("active");
    await page.locator(".design-inspector__controls").waitFor();
    expect(errors).toEqual([]);
    await page.close();
  });

  it("follows a downward drag on the grip and dismisses the phone inspector", async () => {
    const { page, errors } = await open("dark", { width: 390, height: 844 });
    await pick(page, "#card");
    await expandSheet(page);
    const grab = await rect(page, ".design-inspector__grab");
    const x = grab.left + grab.width / 2, y = grab.top + 20;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 60, { steps: 4 });
    expect(await page.locator(".design-inspector").evaluate(node => new DOMMatrix(getComputedStyle(node).transform).f)).toBeCloseTo(54, 0);
    await page.mouse.up();
    await page.locator(".design-inspector").waitFor({ state: "hidden" });
    await page.locator(bar).waitFor();
    expect(errors).toEqual([]);
    await page.close();
  });

  it("gives the inspector controls 44px touch targets on a phone", async () => {
    const { page, errors } = await open("dark", { width: 390, height: 844 }, "reduce", true);
    await pick(page, "#card");
    await expandSheet(page);
    const close = await rect(page, ".design-inspector__close");
    expect(Math.min(close.width, close.height)).toBeGreaterThanOrEqual(44);
    await page.locator(".design-inspector__eye").waitFor();
    const sizes = await page.locator(".design-inspector").evaluate(node => [".design-box__body .design-field", ".design-box__link", ".design-inspector__eye", ".design-text-edit"]
      .flatMap(selector => [...node.querySelectorAll(selector)].filter(item => item.getClientRects().length)
        .map(item => { const box = item.getBoundingClientRect(); return [selector, Math.min(box.width, box.height)] as const; })));
    expect(new Set(sizes.map(([selector]) => selector)).size).toBe(4);
    expect(sizes.filter(([, size]) => size < 44)).toEqual([]);
    if (shots) await page.screenshot({ path: join(shots, "r11-phone-targets-390.png"), fullPage: false });
    expect(errors).toEqual([]);
    await page.close();
  });

  it("gives a finger 44px hit areas on the canvas handles and panel buttons while the visuals stay slim", async () => {
    const { page, errors } = await open("dark", { width: 390, height: 844 }, "reduce", true);
    // Tall enough for three 44px targets down each side; a shorter box shares them.
    await page.locator("#card").evaluate(node => { (node as HTMLElement).style.height = "120px"; });
    await page.locator("#card").tap();
    await page.locator(`${bar}:not([hidden])`).waitFor();
    // How far a press at each target's centre still lands on it, probed across and down.
    const hits = (selectors: string[]) => page.evaluate(selectors => {
      const root = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-inspector"))!.shadowRoot!;
      return selectors.flatMap(selector => [...root.querySelectorAll<HTMLElement>(selector)].filter(node => node.getClientRects().length).map(node => {
        node.scrollIntoView({ block: "center" });
        const box = node.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
        const on = (dx: number, dy: number) => { const top = root.elementFromPoint(x + dx, y + dy); return !!top && node.contains(top); };
        const reach = (dx: number, dy: number) => { let n = 0; while (n < 60 && on(dx * (n + 1), dy * (n + 1))) n++; return n; };
        const name = `${selector} ${node.dataset.kind ?? ""}${node.dataset.side ?? node.dataset.handle ?? node.ariaLabel ?? ""}`;
        return on(0, 0) ? [name, reach(-1, 0) + reach(1, 0) + 1, reach(0, -1) + reach(0, 1) + 1] as const : [name, 0, 0] as const;
      }));
    }, selectors);
    const canvas = await hits([".design-spacing__handle[data-kind=padding]", ".design-geometry__handle:is([data-handle=nw],[data-handle=ne],[data-handle=sw],[data-handle=se])"]);
    expect(canvas.filter(([name]) => name.includes("spacing")).length).toBeGreaterThan(0);
    expect(canvas.filter(([, width, height]) => Math.min(width, height) < 44)).toEqual([]);
    await expandSheet(page);
    const panel = await hits([".design-segments button", ".design-section__tools button", ".design-field input[type=color]", ".design-box__link"]);
    expect(new Set(panel.map(([name]) => name.split(" ")[0])).size).toBe(4);
    expect(panel.filter(([, width, height]) => Math.min(width, height) < 44)).toEqual([]);
    // The link toggle draws a 20px tile, not a grey 44px square over the fields.
    const tile = await page.locator(".design-box__link").first().evaluate(node => { node.setAttribute("aria-pressed", "true"); const style = getComputedStyle(node); return [style.backgroundClip, node.getBoundingClientRect().width - parseFloat(style.paddingLeft) * 2]; });
    expect(tile).toEqual(["content-box", 20]);
    if (shots) await page.screenshot({ path: join(shots, "r13-phone-hits-390.png"), fullPage: false });
    expect(errors).toEqual([]);
    await page.close();
  });

  it("ignores hovering other elements: no dimming flicker and no obstacle work", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#row > span:first-child");
    await frames(page);
    await page.evaluate(() => {
      const host = [...document.querySelectorAll("*")].find(node => node.shadowRoot?.querySelector(".design-quickbar"))!;
      const root = host.shadowRoot!, quick = root.querySelector(".design-quickbar")!, query = root.querySelectorAll.bind(root);
      const seen = (window as any).seen = { fades: 0, rulers: 0 };
      new MutationObserver(() => seen.fades++).observe(quick, { attributeFilter: ["data-faded"] });
      root.querySelectorAll = ((selector: string) => { if (selector.includes("design-spacing__label")) seen.rulers++; return query(selector); }) as typeof root.querySelectorAll;
    });
    const before = await rect(page, bar);
    for (const target of ["#swatch", "#card", "#row > span:last-child", "#row", "#swatch", "#card"]) {
      await page.locator(target).hover();
      await frames(page);
    }
    expect(await rect(page, bar)).toEqual(before);
    expect(await page.evaluate(() => (window as any).seen)).toEqual({ fades: 0, rulers: 0 });
    expect(errors).toEqual([]);
    await page.close();
  });

  it("F2 after a mouse pick enters the first field with its value selected", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    expect(await focused(page)).not.toContain("design-quickbar");
    await page.keyboard.press("F2");
    await expect.poll(() => focused(page)).toContain("|background-color");
    const selection = await page.locator(field("background-color")).evaluate(node => {
      const input = node as HTMLInputElement;
      return [input.selectionStart, input.selectionEnd, input.value.length];
    });
    expect(selection[0]).toBe(0);
    expect(selection[1]).toBe(selection[2]);
    expect(selection[2]).toBeGreaterThan(0);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps focus in a field after Enter, its value selected for the next edit", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    const radius = page.locator(field("border-radius"));
    await radius.focus();
    await page.keyboard.press("Control+A");
    await page.keyboard.type("4+16");
    await page.keyboard.press("Enter");
    await frames(page);
    expect(await focused(page)).toContain("|border-radius");
    expect(await radius.inputValue()).toBe("20");
    expect(await radius.evaluate(node => [(node as HTMLInputElement).selectionStart, (node as HTMLInputElement).selectionEnd])).toEqual([0, 2]);
    expect(await page.locator("#card").evaluate(node => (node as HTMLElement).style.borderRadius)).toBe("20px");
    // Typing replaces the selected value; each Enter is its own undo step.
    await page.keyboard.type("30");
    await page.keyboard.press("Enter");
    expect(await page.locator("#card").evaluate(node => (node as HTMLElement).style.borderRadius)).toBe("30px");
    expect(await focused(page)).toContain("|border-radius");
    await page.locator('.design-inspector__actions [aria-label="Undo"]').click();
    await expect.poll(() => page.locator("#card").evaluate(node => (node as HTMLElement).style.borderRadius)).toBe("20px");
    // The docked inspector's fields let go on Enter, so the next Enter or Escape reaches the canvas.
    const docked = page.locator('.design-inspector__controls [data-property="border-radius"]');
    await docked.focus();
    await page.keyboard.press("Control+A");
    await page.keyboard.type("8");
    await page.keyboard.press("Enter");
    expect(await docked.evaluate(node => node === (node.getRootNode() as ShadowRoot).activeElement)).toBe(false);
    expect(await page.locator("#card").evaluate(node => (node as HTMLElement).style.borderRadius)).toBe("8px");
    expect(errors).toEqual([]);
    await page.close();
  });

  it("arrives once, in its final slot, on a nested selection", async () => {
    const { page, errors } = await open("dark", undefined, "no-preference");
    // The parent's padding badges, still drawn the frame the child is picked, sit where the child's bar goes.
    await page.locator("#card").evaluate(node => { node.innerHTML = '<b id="inner" style="display:block">Inner</b>'; (node as HTMLElement).style.paddingTop = "48px"; });
    await pick(page, "#card");
    await page.locator(bar).evaluate(node => {
      const log = (window as any).arrivals = { animations: 0, slots: [] as string[] };
      const animate = node.animate.bind(node);
      node.animate = ((...args: Parameters<Element["animate"]>) => { log.animations++; return animate(...args); }) as Element["animate"];
      const watch = () => {
        const element = node as HTMLElement;
        if (!element.hidden && getComputedStyle(element).visibility !== "hidden") log.slots.push(element.style.translate);
        requestAnimationFrame(watch);
      };
      requestAnimationFrame(watch);
    });
    await page.locator("#inner").click();
    await page.locator(`${bar}:not([hidden]) [data-property="border-radius"]`).waitFor();
    for (let i = 0; i < 4; i++) await frames(page);
    const { animations, slots } = await page.evaluate(() => (window as any).arrivals);
    expect(new Set(slots.slice(slots.indexOf(slots.at(-1)))).size, slots.join(" | ")).toBe(1);
    // Every visible frame after the pick shows the final slot (the first frames belong to the old selection).
    const after = slots.findIndex((slot: string, i: number) => i > 0 && slot !== slots[0]);
    expect(after === -1 ? [] : slots.slice(after).filter((slot: string) => slot !== slots.at(-1)), slots.join(" | ")).toEqual([]);
    expect(animations).toBe(1);
    // Placed from the child's own badges, not the parent's stale ones, it takes the free side above.
    expect((await rect(page, bar)).bottom).toBeLessThanOrEqual((await rect(page, "#inner")).top);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("takes a quick aimed click before resting on it, and outlines nothing under it", async () => {
    const { page, errors } = await open("dark");
    await pick(page, "#card");
    await page.mouse.move(0, 0);
    const box = (await page.locator(field("border-radius")).boundingBox())!;
    // One jump onto the bar arms nothing and outlines no page element under it.
    await page.mouse.move(box.x + 4, box.y + box.height / 2);
    await frames(page);
    expect(await page.locator(".design-outline--prospective").evaluate(node => getComputedStyle(node).display === "none" || (node as HTMLElement).hidden || !node.getBoundingClientRect().width)).toBe(true);
    // Travelling on it arms it at once, well inside the 50ms rest, so a fast click lands on the field.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 3 });
    await page.mouse.down();
    await page.mouse.up();
    await expect.poll(() => focused(page)).toContain("|border-radius");
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps the phone grab above the breadcrumb, and the element's name readable", async () => {
    const { page, errors } = await open("dark", { width: 390, height: 844 }, "reduce", true);
    await page.evaluate(() => { const card = document.getElementById("card")!; card.id = "kpi-customers"; card.className = "card metric metric--wide metric--highlighted"; });
    await pick(page, "#kpi-customers");
    await expandSheet(page);
    const grab = await rect(page, ".design-inspector__grab"), target = await rect(page, ".design-inspector__target");
    expect(grab.height).toBeGreaterThanOrEqual(44);
    expect(grab.width).toBeGreaterThanOrEqual(44);
    expect(overlaps(grab, target)).toBe(false);
    const hits = await page.locator(".design-inspector__target").evaluate(node => {
      const root = node.getRootNode() as ShadowRoot, box = node.getBoundingClientRect();
      return [0.1, 0.5, 0.9].map(f => root.elementFromPoint(box.left + box.width * f, box.top + box.height / 2)?.className ?? "");
    });
    expect(hits.every(name => !name.includes("grab")), hits.join()).toBe(true);
    // The name shows in full; the classes and parent give way first.
    expect(await page.locator(".design-inspector__target").evaluate(node => [node.textContent, node.scrollWidth <= node.clientWidth])).toEqual(["article#kpi-customers", true]);
    if (shots) await page.screenshot({ path: join(shots, "design-quickbar-r8-390.png") });
    expect(errors).toEqual([]);
    await page.close();
  });
});
