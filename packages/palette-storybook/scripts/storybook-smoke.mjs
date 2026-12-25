// Opens every story and docs page of the built Storybook at 1280 and on a 390px
// touch phone, in light and dark, and fails when one logs an error, throws,
// renders nothing, scrolls sideways or has a serious or critical axe violation.
// With --shots it saves one PNG per story, size and mode for storybook-diff.mjs.
//
//   node scripts/storybook-smoke.mjs [url] [--only <text>] [--shots <dir>] [--modes light,dark]
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { chromium } from "playwright-core";

const args = process.argv.slice(2);
const flag = (name) => {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args.splice(at, 2)[1];
};
const only = flag("--only");
const shots = flag("--shots");
const modes = (flag("--modes") ?? "light,dark").split(",");
const root = "storybook-static";
const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
// A fixed clock: ages, "edited" marks and anything dated read the same on every run.
const NOW = new Date("2026-12-24T10:00:00Z");

const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

function serve() {
  const server = createServer((request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, "http://x").pathname));
    const file = join(root, path.endsWith("/") ? `${path}index.html` : path);
    try {
      const body = readFileSync(file);
      response.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

const server = args[0] ? null : await serve();
const base = (args[0] ?? `http://127.0.0.1:${server.address().port}`).replace(/\/$/, "");
const index = server
  ? JSON.parse(readFileSync(join(root, "index.json"), "utf8"))
  : await (await fetch(`${base}/index.json`)).json();
const entries = Object.values(index.entries).filter((entry) => !only || entry.id.includes(only));
if (!entries.length) throw new Error("No matching entries");

const sizes = [
  { name: "desktop", viewport: { width: 1280, height: 800 } },
  { name: "phone", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
];

// Never the native EyeDropper (AGENTS.md): the flag removes it and the stub replaces it.
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  args: ["--disable-blink-features=EyeDropperAPI", "--font-render-hinting=none"],
});
const failures = [];
let checked = 0;
const started = performance.now();

for (const size of sizes) {
  for (const mode of modes) {
    const context = await browser.newContext({ ...size, deviceScaleFactor: 1, colorScheme: mode, reducedMotion: "reduce" });
    // A full Chrome asks for /favicon.ico on its first page and logs a 404; the Storybook has none and needs none.
    await context.route("**/favicon.ico", (route) => route.fulfill({ status: 204 }));
    await context.addInitScript(() => {
      class EyeDropper {
        open() {
          return Promise.resolve({ sRGBHex: "#85b5ff" });
        }
      }
      Object.defineProperty(globalThis, "EyeDropper", { value: EyeDropper, configurable: true, writable: true });
    });
    const page = await context.newPage();
    await page.clock.setFixedTime(NOW);
    let errors = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text().slice(0, 400));
    });
    page.on("pageerror", (error) => errors.push(String(error)));
    for (const entry of entries) {
      errors = [];
      const view = entry.type === "docs" ? "docs" : "story";
      await page.goto(`${base}/iframe.html?id=${entry.id}&viewMode=${view}&globals=colorMode:${mode}`, { waitUntil: "load" });
      const selector = view === "docs" ? "#storybook-docs .sbdocs" : "#storybook-root > *";
      try {
        await page.waitForSelector(selector, { state: "attached", timeout: 20000 });
        if (view === "story") await page.waitForSelector("html[data-story-ready]", { state: "attached", timeout: 20000 });
      } catch {
        errors.push("rendered nothing (or never reached its state)");
      }
      if (await page.locator(".sb-errordisplay").isVisible()) {
        errors.push(`story error: ${(await page.locator("#error-message").innerText()).slice(0, 300)}`);
      }
      await page.waitForTimeout(view === "docs" ? 800 : 250);
      // The docs MDX has no GFM tables: a markdown table would print as one line of pipes.
      if (view === "docs" && /\|\s*-{3,}\s*\|/.test(await page.locator("#storybook-docs").innerText()))
        errors.push("prints a markdown table as text (| --- |): write it as an HTML table");
      // The Introduction's embeds keep a gap under the radius labels above them.
      if (view === "docs") {
        const gap = await page.evaluate(() => {
          const label = [...document.querySelectorAll(".sb-glance-radius figcaption")].at(-1);
          const frame = document.querySelector(".sb-glance-grid :is(.docs-story, iframe)");
          return label && frame ? frame.getBoundingClientRect().top - label.getBoundingClientRect().bottom : null;
        });
        if (gap !== null && gap < 16) errors.push(`Introduction embeds sit ${Math.round(gap)}px under the radius labels`);
      }
      if (view === "story") {
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        if (wide > 1) errors.push(`scrolls sideways by ${wide}px`);
      }
      // A thread's header actions must not sit on its words, and a phone's sheet opens on the whole latest comment.
      if (view === "story") {
        const thread = await page.evaluate(() => {
          const host = document.querySelector("[data-branch-comments]");
          const dialog = host?.shadowRoot?.querySelector(".dialog:not(.account-dialog)");
          const head = dialog?.querySelector(":scope > .dialog-head");
          const list = dialog?.querySelector(".messages");
          if (!head || !list || !head.getClientRects().length) return [];
          const found = [];
          const box = list.getBoundingClientRect();
          const actions = [...head.querySelectorAll("button")].filter((button) => button.getClientRects().length).map((button) => button.getBoundingClientRect());
          for (const text of list.querySelectorAll(".message-text")) {
            const range = document.createRange();
            range.selectNodeContents(text);
            for (const line of range.getClientRects()) {
              if (line.bottom <= box.top + 1 || line.top >= box.bottom - 1) continue;
              if (actions.some((a) => Math.min(line.right, a.right) - Math.max(line.left, a.left) > 2 && Math.min(line.bottom, a.bottom) - Math.max(line.top, a.top) > 2))
                found.push(`thread header covers “${text.textContent.trim().slice(0, 30)}”`);
            }
          }
          if (host.classList.contains("mobile-sheet") && list.scrollHeight - list.clientHeight - list.scrollTop > 2)
            found.push(`phone thread opens ${Math.round(list.scrollHeight - list.clientHeight - list.scrollTop)}px above its latest comment`);
          return [...new Set(found)];
        });
        errors.push(...thread);
      }
      // A capped composer shows whole lines: its text area is padding plus a whole number of line heights.
      if (view === "story") {
        const sliced = await page.evaluate(() => {
          const root = document.querySelector("[data-branch-comments]")?.shadowRoot;
          return [...(root?.querySelectorAll(".composer textarea") ?? [])].filter((input) => {
            if (!input.getClientRects().length || input.scrollHeight <= input.clientHeight + 1) return false;
            const style = getComputedStyle(input);
            const lines = (input.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) / parseFloat(style.lineHeight);
            return Math.abs(lines - Math.round(lines)) > 0.05;
          }).map((input) => `composer “${input.getAttribute("aria-label")}” cuts a line in half at ${input.clientHeight}px`);
        });
        errors.push(...sliced);
      }
      // The account or setup card over the floating sidebar stands alone: no second panel of another height behind it.
      if (view === "story") {
        const behind = await page.evaluate(() => {
          const sidebar = document.querySelector("[data-branch-comments]")?.shadowRoot?.querySelector(".edge-sidebar:has(> .account-layer)");
          if (!sidebar) return null;
          const style = getComputedStyle(sidebar);
          const painted = !/^(transparent|rgba\(.*,\s*0\))$/.test(style.backgroundColor) || style.boxShadow !== "none";
          const shown = [...sidebar.children].filter((child) => !child.classList.contains("account-layer") && child.checkVisibility({ visibilityProperty: true }) && child.getBoundingClientRect().height > 0);
          return painted || shown.length ? `the card sits on a second panel (${shown.map((child) => child.className.split(" ")[0]).join(", ") || "sidebar surface"})` : null;
        });
        if (behind) errors.push(behind);
      }
      // A loaded usage card fits its rows: no empty band under the last one.
      if (view === "story") {
        const slack = await page.evaluate(() => {
          const card = document.querySelector("[data-branch-comments]")?.shadowRoot?.querySelector('.account-usage[aria-busy="false"]');
          const last = card && [...card.children].filter((child) => child.getClientRects().length).at(-1);
          if (!last) return 0;
          return card.getBoundingClientRect().bottom - parseFloat(getComputedStyle(card).paddingBottom) - last.getBoundingClientRect().bottom;
        });
        if (slack > 8) errors.push(`usage card leaves ${Math.round(slack)}px empty under its last row`);
      }
      // A pin must not sit on the demo site's words ("Ne[TR]port"): anchors in lib/fixtures.ts keep clear of text.
      if (view === "story") {
        const covered = await page.evaluate(() => {
          const sr = document.querySelector("[data-branch-comments]")?.shadowRoot;
          const app = document.querySelector("#app");
          if (!sr || !app) return [];
          const pins = [...sr.querySelectorAll(".pins .pin")].filter((pin) => pin.getClientRects().length).map((pin) => pin.getBoundingClientRect());
          const found = new Set();
          const walker = document.createTreeWalker(app, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (!node.textContent.trim()) continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            for (const text of range.getClientRects())
              for (const pin of pins) {
                const across = Math.min(text.right, pin.right) - Math.max(text.left, pin.left);
                const down = Math.min(text.bottom, pin.bottom) - Math.max(text.top, pin.top);
                if (across > 2 && down > 2) found.add(`pin covers “${node.textContent.trim().slice(0, 30)}”`);
              }
          }
          return [...found];
        });
        errors.push(...covered);
      }
      // Axe reads open shadow roots, so the widget is checked along with the demo page.
      await page.evaluate(axeSource);
      const violations = await page.evaluate(async (docs) => {
        const result = await globalThis.axe.run(docs ? "#storybook-docs" : document, {
          resultTypes: ["violations"],
          rules: { region: { enabled: false } },
          elementRef: true,
        });
        // Two kinds of visible text are not part of a control's label, so axe's
        // label-in-name check skips them here: initials standing in for a photo
        // (a pin named "Comment 2 by Sam Lee: …" shows "SL") and the key hint on
        // a control that declares it in aria-keyshortcuts ("Add comment C").
        // Any other text missing from the name still fails.
        const labelOnly = (element) => {
          const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
          let text = "";
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const parent = node.parentElement;
            if (parent.closest(".avatar, .review-avatar")) continue;
            if (parent.closest("kbd") && element.hasAttribute("aria-keyshortcuts")) continue;
            text += ` ${node.textContent}`;
          }
          const words = (value) => ` ${(value ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
          return !text.trim() || words(element.getAttribute("aria-label") ?? element.title).includes(words(text));
        };
        // Enough context to fix the finding without reopening the story.
        const detail = (rule, element) => {
          const clip = (text) => JSON.stringify((text ?? "").replace(/\s+/g, " ").trim().slice(0, 60));
          if (rule === "label-content-name-mismatch")
            return ` (shows ${clip(element.innerText)}, named ${clip(element.getAttribute("aria-label") ?? element.title)})`;
          if (rule === "aria-hidden-focus") {
            const focusable = [...element.querySelectorAll("button, a[href], input, select, textarea, summary, [tabindex]")].find((node) => node.tabIndex >= 0 && !node.closest("[inert]"));
            return focusable ? ` (focusable: ${focusable.outerHTML.slice(0, 90)})` : "";
          }
          return "";
        };
        for (const violation of result.violations)
          if (violation.id === "label-content-name-mismatch")
            violation.nodes = violation.nodes.filter((node) => !labelOnly(node.element));
        return result.violations
          .filter((violation) => violation.nodes.length)
          .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
          .map((violation) => `axe ${violation.impact} ${violation.id}: ${violation.nodes.slice(0, 3).map((node) => `${node.target.join(" > ")}${detail(violation.id, node.element)}`).join(" | ")}`);
      }, view === "docs");
      errors.push(...violations);
      if (shots) {
        mkdirSync(shots, { recursive: true });
        await page.screenshot({ path: join(shots, `${entry.id}.${size.name}.${mode}.png`), animations: "disabled", caret: "hide" });
      }
      const real = [...new Set(errors)];
      checked++;
      if (checked % 25 === 0) console.log(`${checked} checked`);
      if (real.length) failures.push(`${entry.id} (${size.name}, ${mode})\n    ${real.join("\n    ")}`);
    }
    await context.close();
  }
}

await browser.close();
server?.close();

const seconds = Math.round((performance.now() - started) / 1000);
if (failures.length) {
  console.error(`${failures.length} of ${checked} checks failed in ${seconds}s:\n\n${failures.join("\n\n")}`);
  process.exit(1);
}
console.log(`${checked} checks passed in ${seconds}s (${entries.length} entries; desktop and phone; ${modes.join(" and ")}).`);
