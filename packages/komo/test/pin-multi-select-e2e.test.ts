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
  const threads=['#a','#b','#c'].map((selector,index)=>({id:'t'+(index+1),page:'/',anchor:at(selector),resolved:false,resolvedBy:null,createdAt:index+1,updatedAt:index+1,tags:[],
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
      response.end(`<style>body{margin:0;font:15px system-ui}article{position:absolute;left:96px;width:400px;height:56px;border:1px solid #ccc}#a{top:120px}#b{top:260px}#c{top:400px}</style><article id="a">A</article><article id="b">B</article><article id="c">C</article><script type="module" src="/entry.js"></script>`);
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
});
