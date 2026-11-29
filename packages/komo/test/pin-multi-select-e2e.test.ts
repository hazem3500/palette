// Multi-select of comment pins in real Chrome; uses only a synthetic loopback fixture.
import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const chrome = [process.env.KOMO_E2E_CHROME, "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path): path is string => !!path && existsSync(path));
let directory: string, origin: string;
let server: Server, browser: Browser;

const fixture = `
  import { initPalette } from ${JSON.stringify(resolve("src/index.ts"))};
  import { captureAnchor } from ${JSON.stringify(resolve("src/anchors.ts"))};
  const user={id:'reviewer',name:'Example reviewer',verified:true};
  const key='palette:'+location.origin+':multi';
  localStorage.setItem(key,'fixture-session');
  localStorage.setItem(key+':user',JSON.stringify({token:'fixture-session',user}));
  const at=(selector)=>{const node=document.querySelector(selector),box=node.getBoundingClientRect(),point={x:box.left+30,y:box.top+box.height/2};return captureAnchor(node,point,point);};
  const threads=['#a','#b','#c','#d','#e'].map((selector,index)=>({id:'t'+(index+1),page:'/',anchor:at(selector),resolved:false,resolvedBy:null,createdAt:index+1,updatedAt:index+1,tags:[],
    comments:[{id:'c'+index,author:{id:'author',name:'Avery Example',verified:true},body:'Synthetic note '+(index+1),createdAt:index+1,editedAt:null,reactions:{}}]}));
  window.__patched=[];
  window.fetch=async(input,init)=>{
    const path=new URL(input instanceof URL?input.href:typeof input==='string'?input:input.url).pathname;
    if(init?.method==='PATCH'){window.__patched.push(path.split('/').pop()+':'+init.body);return Response.json({});}
    return Response.json(path.endsWith('/me')?{user}:path.endsWith('/config')?{guests:true,guestResolve:true}:path.endsWith('/threads')?{threads:threads.filter(t=>!window.__patched.some(p=>p.startsWith(t.id+':')))}:{});
  };
  initPalette({endpoint:location.origin,project:'multi',repo:'example/review',branch:'fixture',restoreOpen:false,pollInterval:60000});
`;

beforeAll(async () => {
  if (!chrome) return;
  directory = await mkdtemp(join(tmpdir(), "komo-pin-multi-"));
  await build({
    stdin: { contents: fixture, resolveDir: process.cwd(), loader: "ts" },
    outdir: directory, entryNames: "entry", bundle: true, splitting: true, format: "esm", platform: "browser", target: "es2022",
  });
  server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname === "/") {
      response.setHeader("content-type", "text/html");
      response.end(`<style>body{margin:0;font:15px system-ui}article{position:absolute;left:96px;width:400px;height:56px;border:1px solid #ccc}#a{top:120px}#b{top:260px}#c{top:400px}#d{top:560px;height:20px;padding:0}#e{top:582px;height:20px;padding:0}</style><article id="a">A</article><article id="b">B</article><article id="c">C</article><article id="d">D</article><article id="e">E</article><script type="module" src="/entry.js"></script>`);
      return;
    }
    try {
      const file = resolve(directory, `.${url.pathname}`);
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

describe.skipIf(!chrome)("pin multi-select", () => {
  it("toggles pins with Shift-click, clears on Escape and resolves each selected thread", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`${origin}/`);
    const pin = (id: string) => page.locator(`.pin[data-thread="${id}"]`);
    await pin("t1").waitFor();
    const bar = page.locator(".pick-bar");
    expect(await bar.isHidden()).toBe(true);

    await pin("t1").click({ modifiers: ["Shift"] });
    await pin("t2").click({ modifiers: ["Shift"] });
    expect(await pin("t1").getAttribute("aria-pressed")).toBe("true");
    expect(await bar.textContent()).toContain("2 selected");
    // A modified click selects; it never opens the thread.
    expect(await page.locator("textarea").count()).toBe(0);
    await pin("t2").click({ modifiers: ["Shift"] });
    expect(await bar.textContent()).toContain("1 selected");

    await page.keyboard.press("Escape");
    expect(await bar.isHidden()).toBe(true);
    expect(await pin("t1").getAttribute("aria-pressed")).toBe("false");

    await pin("t1").click({ modifiers: ["Shift"] });
    await pin("t3").click({ modifiers: ["Shift"] });
    await bar.getByRole("button", { name: "Resolve" }).click();
    await page.waitForFunction(() => (window as unknown as { __patched: string[] }).__patched.length === 2);
    const patched = await page.evaluate(() => (window as unknown as { __patched: string[] }).__patched);
    expect(patched.map((entry) => entry.split(":")[0]).sort()).toEqual(["t1", "t3"]);
    expect(patched.every((entry) => entry.includes('"resolved":true'))).toBe(true);
    expect(await bar.isHidden()).toBe(true);
    expect(await page.locator(".sr-only[aria-live=polite]").textContent()).toBe("2 threads resolved");
    await page.close();
  });

  it("marks picked pins apart from the open one, announces the count and returns focus", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`${origin}/`);
    const pin = (id: string) => page.locator(`.pin[data-thread="${id}"]`);
    await pin("t1").waitFor();
    await pin("t1").click({ modifiers: ["Shift"] });
    await pin("t3").click({ modifiers: ["Shift"] });
    const badge = await pin("t1").evaluate((node) => getComputedStyle(node, "::after").content);
    expect(badge).toBe('""');
    expect(await pin("t1").evaluate((node) => getComputedStyle(node).boxShadow)).not.toContain("rgb(67, 136, 255)");
    expect(await page.locator(".pick-bar").textContent()).toContain("2 selected");
    // The count reaches screen readers through the one shared polite region, not a second live region.
    expect(await page.locator(".pick-bar [aria-live]").count()).toBe(0);
    expect(await page.locator('.sr-only[aria-live="polite"]').textContent()).toBe("2 selected");
    // The fixture page paints no background, so auto follows the light page and the bar uses the light theme variables.
    expect(await page.locator(".pick-bar").evaluate((node) => getComputedStyle(node).backgroundColor)).toBe("rgb(255, 255, 255)");
    await page.locator(".pick-bar").getByRole("button", { name: "Clear" }).click();
    expect(await pin("t3").evaluate((node) => node.getRootNode() instanceof ShadowRoot && (node.getRootNode() as ShadowRoot).activeElement === node)).toBe(true);
    await page.close();
  });

  const load = async (options: Parameters<Browser["newContext"]>[0] = {}) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...options });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(`${origin}/`);
    await page.locator('.pin[data-thread="t1"]').waitFor();
    return { context, page, bar: page.locator(".pick-bar"), pin: (id: string) => page.locator(`.pin[data-thread="${id}"]`) };
  };

  it("toggles pins with Cmd or Ctrl-click", async () => {
    const { context, page, bar, pin } = await load();
    await pin("t1").click({ modifiers: ["Meta"] });
    await pin("t2").click({ modifiers: ["Control"] });
    expect(await bar.textContent()).toContain("2 selected");
    expect(await pin("t2").getAttribute("aria-pressed")).toBe("true");
    expect(await page.locator("textarea").count()).toBe(0);
    await context.close();
  });

  it("toggles the focused pin with Shift+Enter and still opens it with a plain Enter", async () => {
    const { context, page, bar, pin } = await load();
    await pin("t1").focus();
    await page.keyboard.press("Shift+Enter");
    expect(await bar.textContent()).toContain("1 selected");
    expect(await pin("t1").getAttribute("aria-pressed")).toBe("true");
    await page.keyboard.press("Shift+Enter");
    expect(await bar.isHidden()).toBe(true);
    await page.keyboard.press("Enter");
    await page.locator("textarea").waitFor();
    await context.close();
  });

  it("selects a pin with a 450 ms touch long press", async () => {
    const { context, page, bar, pin } = await load({ hasTouch: true });
    const box = (await pin("t2").boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const press = (type: string) => pin("t2").evaluate((node, [type, x, y]) =>
      node.dispatchEvent(new PointerEvent(type as string, { pointerType: "touch", pointerId: 7, isPrimary: true, bubbles: true, composed: true, clientX: x as number, clientY: y as number })), [type, x, y]);
    await press("pointerdown");
    await page.waitForTimeout(600);
    await press("pointerup");
    expect(await bar.textContent()).toContain("1 selected");
    expect(await pin("t2").getAttribute("aria-pressed")).toBe("true");
    // The click that follows a long press does not also open the thread.
    await pin("t2").evaluate((node) => node.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true })));
    expect(await page.locator("textarea").count()).toBe(0);
    expect(await bar.textContent()).toContain("1 selected");
    await context.close();
  });

  it("adds threads from a nearby-comments menu to the selection and opens one on a plain click", async () => {
    const { context, page, bar, pin } = await load();
    const rows = page.locator(".pin-cluster .menu-action");
    await page.locator(".pin-cluster summary").click();
    await rows.first().waitFor();
    expect(await rows.count()).toBe(2);
    await pin("t1").click({ modifiers: ["Shift"] });
    // The menu closes when focus moves; open it again.
    if (!(await rows.first().isVisible())) await page.locator(".pin-cluster summary").click();
    await rows.nth(0).click({ modifiers: ["Shift"] });
    expect(await bar.textContent()).toContain("2 selected");
    expect(await rows.nth(0).getAttribute("aria-checked")).toBe("true");
    expect(await rows.nth(1).getAttribute("aria-checked")).toBe("false");
    // The menu stays open so more rows can be added, with the keyboard too.
    await rows.nth(1).focus();
    await page.keyboard.press("Shift+Enter");
    expect(await bar.textContent()).toContain("3 selected");
    expect(await rows.nth(1).getAttribute("aria-checked")).toBe("true");
    await rows.nth(0).click({ modifiers: ["Control"] });
    expect(await bar.textContent()).toContain("2 selected");
    expect(await rows.nth(0).getAttribute("aria-checked")).toBe("false");
    expect(await page.locator("textarea").count()).toBe(0);
    // A plain click opens the thread and drops the selection.
    await rows.nth(0).click();
    await page.locator("textarea").waitFor();
    expect(await bar.isHidden()).toBe(true);
    await context.close();
  });

  it("adds a nearby-comments row with a plain tap once a touch selection is under way", async () => {
    const { context, page, bar, pin } = await load({ hasTouch: true });
    const box = (await pin("t1").boundingBox())!;
    const press = (type: string) => pin("t1").evaluate((node, [type, x, y]) =>
      node.dispatchEvent(new PointerEvent(type as string, { pointerType: "touch", pointerId: 9, isPrimary: true, bubbles: true, composed: true, clientX: x as number, clientY: y as number })), [type, box.x + box.width / 2, box.y + box.height / 2]);
    await press("pointerdown");
    await page.waitForTimeout(600);
    await press("pointerup");
    expect(await bar.textContent()).toContain("1 selected");
    const rows = page.locator(".pin-cluster .menu-action");
    await page.locator(".pin-cluster summary").click();
    await rows.first().waitFor();
    expect(await rows.first().getAttribute("role")).toBe("menuitemcheckbox");
    await rows.first().click();
    expect(await bar.textContent()).toContain("2 selected");
    expect(await rows.first().getAttribute("aria-checked")).toBe("true");
    expect(await page.locator("textarea").count()).toBe(0);
    await context.close();
  });
});
