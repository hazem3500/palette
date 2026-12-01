import { build } from "esbuild";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, mkdir } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expandSheet, openDesign } from "./design-e2e.js";
const chrome = [process.env.KOMO_E2E_CHROME, "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((path): path is string => !!path && existsSync(path));
let directory: string, origin: string, server: Server, browser: Browser;
const evidence = process.env.KOMO_TYPED_EVIDENCE;
beforeAll(async () => {
  if (!chrome) return;
  directory = await mkdtemp(join(tmpdir(), "palette-typed-"));
  if (evidence) await mkdir(evidence, { recursive: true });
  await build({ stdin: { contents: `
    import {initPalette} from ${JSON.stringify(resolve("src/index.ts"))};
    import {tailwindTokens} from ${JSON.stringify(resolve("src/adapters/tailwind.ts"))};
    const listeners=new Set(); const axis={id:"mode",options:[{id:"light"},{id:"dark"}],current:()=>"light",apply(){listeners.forEach(fn=>fn())},subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn)}};
    const qa=window.qa={writes:[],actions:0,theme:()=>axis.apply()};
    document.querySelector('#target').onclick=()=>qa.actions++;
    const user={id:'synthetic-reviewer',name:'Example reviewer',verified:true};
    const key='palette:'+location.origin+':typed';
    localStorage.setItem(key,'synthetic-session');localStorage.setItem(key+':user',JSON.stringify({token:'synthetic-session',user}));
    window.fetch=async(input,init)=>{const method=init?.method??'GET';if(method!=='GET'){qa.writes.push(method);throw Error('Unexpected write')}return Response.json({user,threads:[],guests:true})};
    const tokens=tailwindTokens({tokens:[
      {path:'radius.small',type:'dimension',class:'radius-small',properties:['border-radius'],value:'8px',label:'Small'},
      {path:'radius.large',type:'dimension',class:'radius-large',properties:['border-radius'],value:'24px',label:'Large'},
      // Width keeps the typed single-length Custom editor: radius, padding and the other one-value fields edit in the row.
      {path:'size.small',type:'dimension',class:'size-small',properties:['width'],value:'8px',label:'Small'},{path:'size.wide',type:'dimension',class:'size-wide',properties:['width'],value:'300px',label:'Wide'},
      {path:'space.small',type:'dimension',class:'space-small',properties:['padding'],value:'8px',label:'Small'},
      {path:'layout.flex',type:'other',class:'layout-flex',properties:['display'],value:'flex',label:'Flex'},
      {path:'font.body',type:'fontFamily',class:'font-body',properties:['font-family'],value:'"Body, Face", serif',label:'Body'},
      {path:'shadow.soft',type:'shadow',class:'shadow-soft',properties:['box-shadow'],value:'0px 2px 4px #00000040',label:'Soft'},
      ...Array.from({length:70},(_,i)=>({path:'radius.extra'+i,type:'dimension',class:'radius-extra'+i,properties:['border-radius'],value:i+'px',label:'Extra '+i}))
    ]});
    const mode=new URLSearchParams(location.search).get('mode');if(mode==='floating')document.body.append(document.createElement('aside'));
    window.palette=initPalette({endpoint:location.origin,project:'typed',repo:'example/review',branch:'fixture',pageRoot:mode==='floating'?undefined:document.querySelector('main'),sidebar:mode==='floating'?'edge':'background',frame:{scale:mode==='scaled'},restoreOpen:false,design:{tokens,themes:[axis]}});
  `, resolveDir: process.cwd(), loader: "ts" }, outdir: directory, entryNames: "entry", bundle: true, splitting: true, format: "esm", platform: "browser", target: "es2022" });
  server = createServer(async (request, response) => {
    const url = new URL(request.url || "/", "http://localhost"), path = url.pathname;
    if (path === "/") { response.setHeader("content-type", "text/html"); response.end(`<style>body{margin:0}main{padding:36px;min-height:100vh;box-sizing:border-box}#target{width:230px;height:100px;padding:0;background:#eee;border:1px solid #888;font-family:"Acme, Display", "Fallback Sans", sans-serif}.radius-small{border-radius:8px}.size-small{width:8px}.size-wide{width:300px}.radius-large{border-radius:24px}.space-small{padding:8px}.layout-flex{display:flex}.font-body{font-family:"Body, Face",serif!important}.shadow-soft{box-shadow:0px 2px 4px #00000040}</style><main><button id="target" class="radius-small" ${url.searchParams.has("inline") ? 'style="padding:1rem 2rem !important;border:2px solid red !important;margin:3px !important"' : ""}>Synthetic sample</button></main><script type="module" src="/entry.js"></script>`); return; }
    try { const file = resolve(directory, `.${path}`); if (!file.startsWith(directory + "/")) throw Error(); response.setHeader("content-type", "text/javascript"); response.end(await readFile(file)); } catch { response.statusCode = 404; response.end(); }
  }).listen(0);
  origin = `http://localhost:${(server.address() as { port: number }).port}`;
  browser = await chromium.launch({ executablePath: chrome, args: ["--no-sandbox"] });
});
afterAll(async () => { await browser?.close(); server?.close(); if (directory) await rm(directory, { recursive: true, force: true }); });

describe.skipIf(!chrome).each(["floating", "reflow", "scaled"])("typed Custom in %s", mode => {
  it.each([1280, 390])("previews and commits exact values at %ipx with chronological Undo", async width => {
    const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${origin}/?mode=${mode}`); await page.waitForFunction(() => !!(window as any).palette);
    await openDesign(page); await page.locator("#target").click(); await expandSheet(page);
    const target = page.locator("#target"), undo = page.locator('.design-inspector__actions [aria-label="Undo"]');
    const original = await target.getAttribute("style");
    let opened = "";
    const open = async (property: string) => {
      opened = property;
      const trigger = page.locator(`.design-inspector__controls [data-field-property="${property}"] select[data-picker]`);
      // Keeping an edit adds the action bar, which shortens the sheet; centred, the trigger stays reachable without scrolling the sheet (a scroll closes the popup).
      await trigger.evaluate(node => node.scrollIntoView({ block: "center" }));
      await trigger.click();
      await page.locator(".palette-tokens").waitFor(); if (await page.locator(".palette-tokens__more").isVisible()) await page.locator(".palette-tokens__more").click();
      await page.locator(".palette-custom").waitFor();
    };
    // No Apply button: Enter keeps the value, and closing the popup makes the visit one history entry.
    const keep = async (field: ReturnType<typeof page.locator>) => {
      await field.press("Enter");
      await page.locator(`.design-inspector__controls [data-field-property="${opened}"] select[data-picker]`).click();
      await page.locator(".palette-tokens").waitFor({ state: "detached" });
    };
    const close = async () => {
      await page.locator(`.design-inspector__controls [data-field-property="${opened}"] select[data-picker]`).click();
      await page.locator(".palette-tokens").waitFor({ state: "detached" });
    };
    const exact = page.getByRole("textbox", { name: "CSS value", exact: true });
    const advanced = async () => { const details = page.locator(".palette-typed__advanced"); if (!await details.evaluate(node => (node as HTMLDetailsElement).open)) await details.locator("summary").click(); };
    expect(await page.getByRole("button", { name: "Apply custom", exact: true }).count()).toBe(0);
    const radiusTrigger = page.locator('.design-inspector__controls [data-field-property="border-radius"] select[data-picker]');
    await radiusTrigger.evaluate(node => node.scrollIntoView({ block: "center" }));
    await radiusTrigger.click();
    await page.locator('.palette-tokens [role="listbox"]').waitFor();
    if (evidence) await page.screenshot({ path: join(evidence, `tokens-${mode}-${width}.png`) });
    const search = page.getByRole("combobox", { name: "Search tokens for border-radius" });
    await search.fill("Large");
    await page.locator('.palette-tokens [role="option"]').hover();
    expect(await target.evaluate(node => getComputedStyle(node).borderRadius)).toBe("24px");
    expect(await undo.isDisabled()).toBe(true);
    await page.evaluate(() => (window as any).qa.theme());
    expect(await search.inputValue()).toBe("Large");
    await page.keyboard.press("Escape"); expect(await target.getAttribute("style")).toBe(original);
    await radiusTrigger.focus(); await page.keyboard.press("Enter");
    await search.fill("Large"); await search.press("ArrowDown");
    expect(await target.evaluate(node => getComputedStyle(node).borderRadius)).toBe("24px");
    await search.press("Enter"); await undo.click();
    expect(await target.getAttribute("class")).toBe("radius-small");
    await open("width");
    const number = page.locator(".palette-tokens").getByRole("textbox", { name: "Width", exact: true });
    await number.fill(""); await page.evaluate(() => (window as any).qa.theme());
    expect(await number.inputValue()).toBe(""); expect(await number.getAttribute("aria-invalid")).toBe("true");
    await number.fill("120");
    expect(await target.evaluate(node => node.style.width)).toBe("120px"); expect(await undo.isDisabled()).toBe(true);
    await page.keyboard.press("Escape"); expect(await target.getAttribute("style")).toBe(original);
    await open("width"); await number.fill("8"); await keep(number);
    expect(await page.locator('.design-inspector__controls [data-field-property="width"]').getAttribute("data-token-mode")).toBe("custom");
    // Tokens come first: the chip opens on them.
    await page.locator('.design-inspector__controls [data-field-property="width"] select[data-picker]').click(); await page.locator('.palette-tokens [role="option"]').filter({ hasText: "Small" }).click();
    expect(await page.locator('.design-inspector__controls [data-field-property="width"]').getAttribute("data-token-mode")).not.toBe("custom");
    await undo.click();
    expect(await page.locator('.design-inspector__controls [data-field-property="width"]').getAttribute("data-token-mode")).toBe("custom");
    await undo.click(); expect(await target.getAttribute("style")).toBe(original);
    await open("border-radius"); await advanced(); await exact.fill("25% 30% / 10px 50%"); await exact.press("Enter");
    expect(await target.evaluate(node => node.style.borderRadius)).toBe("25% 30% / 10px 50%");
    expect(await page.locator('.design-inspector__controls [data-field-property="border-radius"]').getAttribute("data-token-mode")).toBe("custom");
    await undo.click(); expect(await target.getAttribute("style")).toBe(original);
    await open("padding"); await advanced(); await exact.fill("calc(1rem + 2px)"); await keep(exact);
    expect(await target.evaluate(node => node.style.padding)).toBe("calc(2px + 1rem)");
    await page.getByRole("button", { name: "Before", exact: true }).click();
    expect(await target.getAttribute("style")).toBe(original);
    await page.getByRole("button", { name: "After", exact: true }).click();
    expect(await target.evaluate(node => node.style.padding)).toBe("calc(2px + 1rem)");
    await page.keyboard.press("v"); expect(await target.getAttribute("style")).toBe(original);
    await openDesign(page);
    await expandSheet(page);
    expect(await target.evaluate(node => node.style.padding)).toBe("calc(2px + 1rem)");
    // Layout is a keyword field: its own listbox applies; its token chip lists tokens only.
    await page.locator('.design-inspector__controls [data-field-property="display"] > select').click();
    await page.locator('.palette-select [role="option"]').filter({ hasText: /^grid$/ }).click();
    expect(await target.evaluate(node => node.style.display)).toBe("grid");
    await undo.click(); expect(await target.evaluate(node => node.style.padding)).toBe("calc(2px + 1rem)");
    await undo.click(); expect(await target.getAttribute("style")).toBe(original);
    await open("font-family"); expect(await page.locator(".palette-typed__sample span").textContent()).toBe("Acme, Display");
    await advanced(); const stack = '"Other, Face", "Fallback Sans", serif'; await exact.fill(stack);
    if (evidence) await page.screenshot({ path: join(evidence, `font-${mode}-${width}.png`) });
    await page.keyboard.press("Escape"); expect(await target.getAttribute("style")).toBe(original);
    await open("font-family"); await advanced(); await exact.fill(stack); await keep(exact);
    expect(await target.evaluate(node => node.style.fontFamily)).toBe(stack);
    await undo.click(); expect(await target.getAttribute("style")).toBe(original);
    await page.getByRole("button", { name: "Add shadow", exact: true }).click(); await open("box-shadow");
    const x = page.getByRole("textbox", { name: "Layer 1 x offset", exact: true });
    await x.fill("12");
    if (evidence) await page.screenshot({ path: join(evidence, `shadow-${mode}-${width}.png`) });
    // Every control is inside the popup's visible area: nothing sits under a footer or past the viewport.
    const reach = await page.locator(".palette-custom").evaluate(box => {
      const popup = box.closest(".palette-tokens")!.getBoundingClientRect(), body = box.closest(".palette-tokens")!.querySelector<HTMLElement>(".palette-tokens__custom")!;
      const root = box.getRootNode() as ShadowRoot;
      // Scrolls only the popup's one scroll area to each control, then hit-tests its center.
      return [...box.querySelectorAll<HTMLElement>("input,select,button,summary")].filter(node => node.getClientRects().length && !node.matches("details:not([open]) :not(summary)")).filter(node => {
        const frame = body.getBoundingClientRect();
        let rect = node.getBoundingClientRect();
        if (rect.bottom > frame.bottom) body.scrollTop += rect.bottom - frame.bottom;
        if (rect.top < frame.top) body.scrollTop -= frame.top - rect.top;
        rect = node.getBoundingClientRect();
        const hit = root.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return !(rect.top >= popup.top - 0.5 && rect.bottom <= popup.bottom + 0.5 && rect.bottom <= innerHeight && (hit === node || node.contains(hit) || hit?.contains(node)));
      }).map(node => node.getAttribute("aria-label") || node.textContent);
    });
    expect(reach).toEqual([]);
    await keep(x); expect(await target.evaluate(node => node.style.boxShadow)).toContain("12px");
    await undo.click(); await undo.click(); expect(await target.getAttribute("style")).toBe(original);
    await page.getByRole("button", { name: "Add shadow", exact: true }).click(); await open("box-shadow"); await page.getByRole("button", { name: "Add shadow layer", exact: true }).click(); await close();
    await page.getByRole("button", { name: "Comment", exact: true }).click();
    await page.locator(".draft-proposal .design-toggle").waitFor();
    await page.locator(".draft-proposal").getByRole("button", { name: "Before", exact: true }).click();
    await expect.poll(() => target.getAttribute("style")).toBe(original);
    await page.locator(".draft-proposal").getByRole("button", { name: "After", exact: true }).click();
    await expect.poll(() => target.evaluate(node => node.style.boxShadow)).not.toBe("");
    await page.keyboard.press("Escape");
    await expect.poll(() => target.getAttribute("style")).toBe(original);
    await openDesign(page); await expandSheet(page);
    await open("width");
    await number.fill("1");
    await page.locator('.palette-custom select[aria-label="Width unit"]').selectOption("rem");
    await close(); expect(await target.evaluate(node => node.style.width)).toBe("1rem");
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    expect(await target.getAttribute("style")).toBe(original);
    expect(await target.getAttribute("class")).toBe("radius-small");
    expect(await page.evaluate(() => ({writes:(window as any).qa.writes,actions:(window as any).qa.actions}))).toEqual({ writes: [], actions: 0 });
    expect(errors).toEqual([]); await page.close();
  });
  it("preserves host shorthand, unrelated declarations and priorities", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    await page.goto(`${origin}/?mode=${mode}&inline`); await page.waitForFunction(() => !!(window as any).palette);
    const target = page.locator("#target"), original = await target.getAttribute("style");
    await openDesign(page); await target.click();
    const open = async () => {
      await page.locator('.design-inspector__controls [data-field-property="width"] select[data-picker]').click();
      await page.locator(".palette-tokens").waitFor(); if (await page.locator(".palette-tokens__more").isVisible()) await page.locator(".palette-tokens__more").click();
    };
    const number = page.locator(".palette-tokens").getByRole("textbox", { name: "Width", exact: true });
    await open(); await number.fill("140");
    await page.keyboard.press("Escape"); expect(await target.getAttribute("style")).toBe(original);
    await open(); await number.fill("150"); await number.press("Enter");
    expect(await target.evaluate(node => [node.style.padding,node.style.getPropertyPriority("padding"),node.style.border,node.style.getPropertyPriority("border"),node.style.margin])).toEqual(["1rem 2rem","important","2px solid red","important","3px"]);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    expect(await target.getAttribute("style")).toBe(original);
    await page.close();
  });

  it("opens a select inside the Custom popup above the popup and keeps the popup open", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    await page.goto(`${origin}/?mode=${mode}`); await page.waitForFunction(() => !!(window as any).palette);
    await openDesign(page); await page.locator("#target").click(); await expandSheet(page);
    await page.locator('.design-inspector__controls [data-field-property="width"] select[data-picker]').click();
    await page.locator(".palette-tokens").waitFor(); if (await page.locator(".palette-tokens__more").isVisible()) await page.locator(".palette-tokens__more").click();
    const unit = page.locator('.palette-custom select[aria-label="Width unit"]');
    await unit.click();
    const menu = page.locator(".palette-select");
    await menu.waitFor();
    // Every option in view in the select's own listbox is hit-testable over the popup it opened from.
    const hits = await menu.evaluate(list => {
      const root = list.getRootNode() as ShadowRoot, frame = list.getBoundingClientRect();
      return [...list.querySelectorAll("[role=option]")].flatMap(option => {
        const box = option.getBoundingClientRect(), y = box.top + box.height / 2;
        return y > frame.top && y < frame.bottom ? [list.contains(root.elementFromPoint(box.left + box.width / 2, y))] : [];
      });
    });
    expect(hits.length).toBeGreaterThan(1);
    expect(hits.every(Boolean)).toBe(true);
    await menu.locator("[role=option]").filter({ hasText: /^rem$/ }).click();
    await expect.poll(() => unit.inputValue()).toBe("rem");
    expect(await page.locator(".palette-tokens").count()).toBe(1);
    expect(await page.locator(".palette-tokens .palette-custom").count()).toBe(1);
    await page.close();
  });

});
