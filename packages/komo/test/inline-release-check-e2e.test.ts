// Inline release-check regressions in real Chrome; uses only a synthetic loopback fixture.
import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const chrome = [process.env.KOMO_E2E_CHROME, "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path): path is string => !!path && existsSync(path));
let directory: string, origin: string;
let server: Server, browser: Browser;

// s1 and s2 share #a (a stack); t3 sits on #b and t4 on #c. A PATCH waits for __release, and
// thread ids in __fail answer 500.
const fixture = `
  import { initPalette } from ${JSON.stringify(resolve("src/index.ts"))};
  import { captureAnchor } from ${JSON.stringify(resolve("src/anchors.ts"))};
  const user={id:'reviewer',name:'Example reviewer',verified:true};
  const key='palette:'+location.origin+':release';
  localStorage.setItem(key,'fixture-session');
  localStorage.setItem(key+':user',JSON.stringify({token:'fixture-session',user}));
  const at=(selector)=>{const node=document.querySelector(selector),box=node.getBoundingClientRect(),point={x:box.left+30,y:box.top+box.height/2};return captureAnchor(node,point,point);};
  const threads=[['s1','#a'],['s2','#a'],['t3','#b'],['t4','#c']].map(([id,selector],index)=>({id,page:'/',anchor:at(selector),resolved:false,resolvedBy:null,createdAt:index+1,updatedAt:index+1,tags:[],
    comments:[{id:'c'+index,author:{id:'author',name:'Avery Example',verified:true},body:'Synthetic note '+id,createdAt:index+1,editedAt:null,reactions:{}}]}));
  window.__patched=[];window.__fail=[];window.__hold=false;window.__release=()=>{};
  const gate=new Promise((done)=>{window.__release=done;});
  window.fetch=async(input,init)=>{
    const path=new URL(input instanceof URL?input.href:typeof input==='string'?input:input.url).pathname;
    if(init?.method==='PATCH'){
      const id=path.split('/').pop();
      if(window.__hold)await gate;
      if(window.__fail.includes(id))return new Response('{"error":"nope"}',{status:500,headers:{'content-type':'application/json'}});
      window.__patched.push(id+':'+JSON.parse(init.body).resolved);
      return Response.json({});
    }
    const resolved=(id)=>window.__patched.filter((entry)=>entry.startsWith(id+':')).pop()==='true'||false;
    return Response.json(path.endsWith('/me')?{user}:path.endsWith('/config')?{guests:true,guestResolve:true}:path.endsWith('/threads')?{threads:threads.filter((t)=>!resolved(t.id))}:{});
  };
  initPalette({endpoint:location.origin,project:'release',repo:'example/review',branch:'fixture',restoreOpen:false,pollInterval:60000});
`;

beforeAll(async () => {
  if (!chrome) return;
  directory = await mkdtemp(join(tmpdir(), "komo-release-check-"));
  await build({
    stdin: { contents: fixture, resolveDir: process.cwd(), loader: "ts" },
    outdir: directory, entryNames: "entry", bundle: true, splitting: true, format: "esm", platform: "browser", target: "es2022",
  });
  server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname === "/") {
      response.setHeader("content-type", "text/html");
      response.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font:15px system-ui;height:3000px}article{position:absolute;left:96px;width:400px;height:56px;border:1px solid #ccc}#a{top:120px}#b{top:260px}#c{top:400px}</style><article id="a">A</article><article id="b">B</article><article id="c">C</article><script type="module" src="/entry.js"></script>`);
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
  browser = await chromium.launch({ executablePath: chrome, args: ["--no-sandbox", "--disable-blink-features=EyeDropperAPI"] });
});

afterAll(async () => {
  await browser?.close();
  server?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
});

type Fixture = { __patched: string[]; __fail: string[]; __hold: boolean; __release(): void };
const shadow = (page: Page, run: string) => page.evaluate(`(() => { const root = document.body.lastElementChild.shadowRoot; ${run} })()`);

describe.skipIf(!chrome)("inline release-check fixes", () => {
  it("makes a faded thread card inert and keeps a focus destination when it closes", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`${origin}/`);
    await page.locator('.pin[data-thread="t3"]').click();
    await page.locator(".dialog textarea").focus();
    await page.evaluate(() => window.scrollBy(0, 1600));
    await page.waitForSelector(".dialog[data-away]", { state: "attached" });
    expect(await shadow(page, `return root.querySelector(".dialog[data-away]").inert`)).toBe(true);
    // Focus moved out of the invisible card instead of staying on a control nobody can see.
    expect(await shadow(page, `return !!root.activeElement && !root.querySelector(".dialog").contains(root.activeElement)`)).toBe(true);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.body.lastElementChild!.shadowRoot!.querySelector(".dialog:not(.account-dialog)"));
    expect(await shadow(page, `return !!root.activeElement`)).toBe(true);
    await page.close();
  });

  it("announces a bulk resolve after the saves settle, reports failures and undoes the batch", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`${origin}/`);
    await page.locator('.pin[data-thread="t3"]').waitFor();
    await page.evaluate(() => { const w = window as unknown as Fixture; w.__hold = true; w.__fail = ["t4"]; });
    await page.locator('.pin[data-thread="t3"]').click({ modifiers: ["Shift"] });
    await page.locator('.pin[data-thread="t4"]').click({ modifiers: ["Shift"] });
    await page.locator(".pick-bar").getByRole("button", { name: "Resolve" }).click();
    await page.waitForTimeout(150);
    expect(await page.locator("[aria-live=polite]").textContent()).not.toMatch(/resolved/);
    await page.evaluate(() => (window as unknown as Fixture).__release());
    await page.locator(".toast").waitFor();
    const notice = (await page.locator(".toast").textContent())!;
    expect(notice).toMatch(/Couldn't resolve 1 thread/);
    expect(notice).toMatch(/1 thread resolved|1 resolved/);
    // The failed thread stays open and pinned.
    await page.locator('.pin[data-thread="t4"]').waitFor();
    await page.evaluate(() => { (window as unknown as Fixture).__fail = []; });
    await page.getByRole("button", { name: "Undo" }).click();
    await page.waitForFunction(() => (window as unknown as Fixture).__patched.includes("t3:false"));
    await page.locator('.pin[data-thread="t3"]').waitFor();
    await page.close();
  });

  it("keeps a same-target stack on its element while scrolling", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`${origin}/`);
    await page.locator(".pin-stack").waitFor();
    await page.waitForTimeout(300);
    const offsets = await page.evaluate(async () => {
      const root = document.body.lastElementChild!.shadowRoot!;
      let stack = root.querySelector<HTMLElement>(".pin-stack")!;
      const card = document.querySelector("#a")!;
      const offset = () => stack.getBoundingClientRect().top - card.getBoundingClientRect().top;
      const before = offset(), samples: number[] = [];
      for (let i = 0; i < 10; i++) {
        window.scrollBy(0, 8);
        await new Promise(requestAnimationFrame);
        await new Promise((done) => setTimeout(done));
        stack = root.querySelector<HTMLElement>(".pin-stack")!;
        samples.push(Math.abs(offset() - before));
      }
      return { samples, connected: true, translate: stack.style.translate };
    });
    expect(Math.max(...offsets.samples)).toBeLessThan(1.5);
    await page.close();
  });

  it("uses the full-width sheet and hides the toolbar on a phone in landscape", async () => {
    const context = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await page.goto(`${origin}/`);
    await page.locator('.pin[data-thread="t3"]').click();
    await page.waitForFunction(() => document.body.lastElementChild!.classList.contains("mobile-sheet"));
    await page.waitForTimeout(400);
    expect(await shadow(page, `return { width: root.querySelector(".dialog:not(.account-dialog)").getBoundingClientRect().width, toolbar: getComputedStyle(root.querySelector(".toolbar")).visibility }`)).toEqual({ width: 844, toolbar: "hidden" });
    await context.close();
  });
});
