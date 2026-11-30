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
let server: Server, browser: Browser;

const html = `<html><meta name="viewport" content="width=device-width,initial-scale=1"><style>
body{margin:0;background:#fafafa;color:#131213;font:16px system-ui,sans-serif}
main{box-sizing:border-box;min-height:1600px;padding:120px 40px}
.box{box-sizing:border-box;margin:40px 24px 40px 32px;padding:12px;background:#e8e8e8}
#big{width:240px;height:120px;padding:16px}#s40{width:120px;height:40px}#s36{width:120px;height:36px}
#grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}#row{display:flex;gap:8px}#row>span{padding:8px;background:#e8e8e8}
</style><main><article id="big" class="box">Big</article><div id="s40" class="box"></div><div id="s36" class="box"></div>
<div id="grid"><div id="cell" class="box">Cell</div><div class="box">B</div></div><div id="outer" class="box" style="width:260px">A <span id="inner">inline text</span> here</div></main><script type="module" src="/entry.js"></script></html>`;

beforeAll(async () => {
  if (!chrome) return;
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

describe.skipIf(!chrome)("phone touch targets in Design mode", () => {
  it("keeps every margin and padding handle a 44px tap area that no other handle covers", async () => {
    for (const id of ["#big", "#s40", "#s36"]) {
      const { page, errors } = await phone();
      await select(page, id);
      const spacing = await reach(page, [".design-spacing__handle"]);
      expect(spacing.filter(([name]) => name.includes("margin")).length, id).toBe(4);
      expect(spacing.filter(([, width, height]) => Math.min(width, height) < 44), id).toEqual([]);
      expect(await crossings(page), id).toEqual([]);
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
      expect(corners.filter(([, width, height]) => Math.min(width, height) < 44), id).toEqual([]);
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
});
