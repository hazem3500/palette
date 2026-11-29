import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, expect, it } from "vitest";

// The open thread card sits where it hides no host button and not its own anchor.
const chrome = [process.env.KOMO_E2E_CHROME, "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path): path is string => !!path && existsSync(path));
let directory: string, origin: string;
let server: Server, browser: Browser;

beforeAll(async () => {
  if (!chrome) return;
  directory = await mkdtemp(join(tmpdir(), "komo-thread-placement-"));
  await build({
    stdin: { contents: `
      import { initPalette } from ${JSON.stringify(resolve("src/index.ts"))};
      import { captureAnchor } from ${JSON.stringify(resolve("src/anchors.ts"))};
      const user={id:'reviewer',name:'Example reviewer',verified:true};
      const key='palette:'+location.origin+':thread-placement';
      localStorage.setItem(key,'fixture-session');
      localStorage.setItem(key+':user',JSON.stringify({token:'fixture-session',user}));
      const threads=[...document.querySelectorAll('article')].map((card,index)=>{
        const box=card.getBoundingClientRect(),point={x:box.left+24,y:box.top+24};
        return {id:'thread-'+index,page:'/',anchor:captureAnchor(card,point,point),resolved:false,resolvedBy:null,createdAt:1,updatedAt:1,tags:[],comments:[{id:'comment-'+index,author:user,body:'Synthetic review '+index,createdAt:1,editedAt:null,reactions:{}}]};
      });
      window.fetch=async(input)=>{
        const path=new URL(input instanceof URL?input.href:typeof input==='string'?input:input.url).pathname;
        return Response.json(path.endsWith('/me')?{user}:path.endsWith('/config')?{guests:true}:path.endsWith('/threads')?{threads}:{});
      };
      window.palette=initPalette({endpoint:location.origin,project:'thread-placement',repo:'example/review',branch:'fixture',restoreOpen:false,pollInterval:60000});
    `, resolveDir: process.cwd(), loader: "ts" },
    outdir: directory, entryNames: "entry", bundle: true, splitting: true, format: "esm", platform: "browser", target: "es2022",
  });
  server = createServer(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    if (path === "/") {
      response.setHeader("content-type", "text/html");
      response.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font:15px system-ui}article{position:absolute;left:120px;top:260px;width:260px;height:120px;padding:20px;border:1px solid #bbb;border-radius:12px;background:#eee;box-sizing:border-box}.row{position:absolute;left:400px;top:262px;display:flex;gap:12px}.row button,.row a{padding:10px 18px;font:inherit}.tall{height:2400px}</style><article id="card-0">Review card</article><div class="row"><button>Save</button><button>Share</button><a href="#x">Docs</a><button>More</button></div><div class="tall"></div><script type="module" src="/entry.js"></script>`);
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
  await new Promise((done) => server ? server.close(done) : done(undefined));
  if (directory) await rm(directory, { recursive: true, force: true });
});


it.skipIf(!chrome)("places the open thread card where it covers no button and not its anchor", { timeout: 60000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await page.goto(origin);
  await page.locator('.pin[data-thread="thread-0"]').waitFor();
  await page.locator('.pin[data-thread="thread-0"]').click();
  await page.locator(".dialog:not(.account-dialog)").waitFor();
  await page.waitForTimeout(600);
  const measure = () => page.evaluate(() => {
    const root = document.body.lastElementChild!.shadowRoot!;
    const card = root.querySelector<HTMLElement>(".dialog:not(.account-dialog)")!.getBoundingClientRect();
    const hits = (box: DOMRect) => card.left < box.right && card.right > box.left && card.top < box.bottom && card.bottom > box.top;
    return {
      card: { x: card.x, y: card.y },
      buttons: [...document.querySelectorAll(".row > *")].filter((el) => hits(el.getBoundingClientRect())).length,
      anchor: hits(document.querySelector("#card-0")!.getBoundingClientRect()),
    };
  });
  const first = await measure();
  if (process.env.PLACEMENT_SHOT) await page.screenshot({ path: process.env.PLACEMENT_SHOT });
  expect(first.buttons).toBe(0);
  expect(first.anchor).toBe(false);
  // Scrolling keeps the side the card chose.
  const before = await page.evaluate(() => document.querySelector("#card-0")!.getBoundingClientRect().top);
  await page.mouse.wheel(0, 40);
  await page.waitForTimeout(300);
  const after = await measure();
  const moved = before - (await page.evaluate(() => document.querySelector("#card-0")!.getBoundingClientRect().top));
  expect(after.buttons).toBe(0);
  expect(Math.abs(first.card.x - after.card.x)).toBeLessThan(1);
  expect(Math.abs(first.card.y - moved - after.card.y)).toBeLessThan(2);
  await context.close();
});
