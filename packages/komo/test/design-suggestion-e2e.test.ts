import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDesign } from "./design-e2e.js";

// Edit padding and colour, press "Send as suggestion", post it, and see the CSS diff card;
// Preview (Before/After) flips the real page style.
const chrome = [process.env.KOMO_E2E_CHROME, "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path): path is string => !!path && existsSync(path));
const shot = process.env.KOMO_SHOT_PATH ?? join(tmpdir(), "komo-design-suggestion.png");
let directory: string, origin: string;
let server: Server, browser: Browser;

beforeAll(async () => {
  if (!chrome) return;
  directory = await mkdtemp(join(tmpdir(), "komo-suggestion-"));
  await build({
    stdin: { contents: `
      import { initPalette } from ${JSON.stringify(resolve("src/index.ts"))};
      import { discoverCssTokens } from ${JSON.stringify(resolve("src/adapters/css-variables.ts"))};
      const user={id:'synthetic-reviewer',name:'Example reviewer',verified:true};
      const key='palette:'+location.origin+':suggestion';
      localStorage.setItem(key,'synthetic-session');
      localStorage.setItem(key+':user',JSON.stringify({token:'synthetic-session',user}));
      const qa=window.suggestionQA={posts:[]};
      window.fetch=async(input,init)=>{const path=new URL(String(input instanceof Request?input.url:input)).pathname,method=init?.method??'GET';
        if(method==='POST'&&path.endsWith('/threads')){qa.posts.push(JSON.parse(init.body));return Response.json({id:'posted-thread',commentId:'posted-comment'})}
        return Response.json(path.endsWith('/me')?{user}:path.endsWith('/config')?{guests:true}:path.endsWith('/threads')?{threads:qa.posts.map(post=>({id:'posted-thread',page:post.page,anchor:post.anchor,tags:[],resolved:false,resolvedBy:null,createdAt:1,updatedAt:1,comments:[{id:'posted-comment',body:post.body,author:user,createdAt:1,editedAt:null,reactions:{}}]}))}:{})};
      window.palette=initPalette({endpoint:location.origin,project:'suggestion',repo:'example/review',branch:'fixture',sidebar:'edge',restoreOpen:false,pollInterval:60000,design:{tokens:discoverCssTokens()}});
    `, resolveDir: process.cwd(), loader: "ts" },
    outdir: directory, entryNames: "entry", bundle: true, splitting: true, format: "esm", platform: "browser", target: "es2022",
  });
  server = createServer(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    if (path === "/") {
      response.setHeader("content-type", "text/html");
      response.end(`<html><style>html{color-scheme:dark}body{margin:0;font:16px system-ui;background:#141414;color:#ededed}main{min-height:calc(100vh - 80px);padding:70px}#card{width:240px;height:96px;padding:16px;background:#2a2a2a;color:#ededed}</style><main><article id="card">Example card</article></main><script type="module" src="/entry.js"></script></html>`);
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

async function deselect(page: import("playwright-core").Page) {
  const point = await page.evaluate(() => {
    for (let y = innerHeight - 4; y > 0; y -= 24) for (let x = 4; x < innerWidth; x += 24) {
      const node = document.elementFromPoint(x, y);
      if (node === document.body || node === document.documentElement || node === document.querySelector("main")) return [x, y];
    }
    return null;
  });
  if (!point) throw new Error("No empty canvas to click");
  await page.mouse.click(point[0], point[1]);
  await page.locator(".design-inspector__empty").waitFor();
}

describe.skipIf(!chrome)("send as suggestion", () => {
  it("turns padding and colour edits into a posted CSS diff with a live preview", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(origin);
    await page.waitForFunction(() => !!(window as any).palette);
    await openDesign(page);
    await page.locator("#card").click();
    const padding = page.locator('.design-inspector [data-property="padding"]');
    await padding.fill("24");
    await padding.press("Enter");
    await page.locator('.design-inspector [data-property="color"]').fill("#cc0000");
    await page.locator(".design-inspector__target").click();
    await expect.poll(() => page.locator("#card").evaluate(node => [node.style.padding, getComputedStyle(node).color])).toEqual(["24px", "rgb(204, 0, 0)"]);
    await deselect(page);
    await page.locator(".design-inspector__pending").getByRole("button", { name: "Send as suggestion", exact: true }).click();

    const draft = page.locator(".draft-proposal");
    await draft.locator(".design-diffblock").waitFor();
    await page.getByRole("button", { name: "Post comment", exact: true }).click();
    await page.waitForFunction(() => (window as any).suggestionQA.posts.length === 1);
    const body: string = await page.evaluate(() => (window as any).suggestionQA.posts[0].body);
    expect(body).toMatch(/^Proposed style changes \(preview only\)\nTarget: #card\nSummary: padding 16px to 24px, color rgb\(237, 237, 237\) to rgb\(204, 0, 0\)\n```diff\n#card \{\n-  padding: 16px;\n\+  padding: 24px;\n-  color: rgb\(237, 237, 237\);\n\+  color: rgb\(204, 0, 0\);\n\}\n```$/);

    // The posted comment renders as a diff card; Before/After toggles the real page style.
    const card = page.locator(".design-card").filter({ has: page.locator(".design-diffblock") }).last();
    await card.locator(".design-diffblock").waitFor();
    await card.getByRole("button", { name: "Copy CSS diff" }).waitFor();
    expect(await card.locator(".design-diff-add").allTextContents()).toEqual(["+  padding: 24px;", "+  color: rgb(204, 0, 0);"]);
    expect(await card.locator(".design-diff-del").allTextContents()).toEqual(["-  padding: 16px;", "-  color: rgb(237, 237, 237);"]);
    const style = () => page.locator("#card").evaluate(node => getComputedStyle(node).padding);
    await card.getByRole("button", { name: "Before", exact: true }).click();
    await expect.poll(style).toBe("16px");
    await card.getByRole("button", { name: "After", exact: true }).click();
    await expect.poll(style).toBe("24px");
    await card.locator(".design-diffblock").scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await mkdir(dirname(shot), { recursive: true });
    await page.screenshot({ path: shot });
    expect(errors).toEqual([]);
    await page.close();
  });
});
