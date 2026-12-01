// Local playground: a realistic host page with Palette mounted against an in-memory API.
// Not shipped. `node playground/serve.mjs` builds this file and serves it.
import { initPalette } from "../src/index.ts";

const params = new URLSearchParams(location.search);
const now = Date.now();
const focus = params.has("focus");
const worst = params.get("data") === "worst";
const people = {
  alex: { id: "alex", name: "Alex Morgan", verified: true },
  sam: { id: "sam", name: worst ? "Aleksandra Wiśniewska-Kowalczyk" : "Sam Lee", verified: true, accentColor: "#7c5cff" },
  taylor: { id: "taylor", name: "Taylor Reed", verified: true, accentColor: "#0ea371" },
};
const me = params.has("guest") ? null : people.alex;
let seq = 0;
const comment = (body: string, author = people.sam, ago = 3600e3) => ({
  id: `c${++seq}`,
  body,
  author,
  createdAt: now - ago,
  editedAt: null,
  reactions: {},
});
const anchor = (selector: string, x = 0.5, y = 0.5) => ({
  selector,
  text: "",
  x,
  y,
  width: 0,
  height: 0,
  pageX: 0,
  pageY: 0,
  viewportWidth: 1280,
});
const thread = (id: string, selector: string, comments: ReturnType<typeof comment>[], extra: object = {}) => ({
  id,
  page: "/",
  anchor: anchor(selector, 0.92, 0.18),
  resolved: false,
  resolvedBy: null,
  createdAt: comments[0]!.createdAt,
  updatedAt: comments.at(-1)!.createdAt,
  tags: [],
  comments,
  ...extra,
});
const metric = document.querySelector<HTMLElement>("#kpi-customers");
if (worst && metric) metric.id = "enterprise-customer-retention-and-subscription-metrics";
const threads: any[] = params.has("empty")
  ? []
  : [
      thread("t-hero", "#hero-title", [
        comment("Headline feels a bit long on phones. Could we drop “for every team”?", people.sam, 7200e3),
        comment("Agreed, let's try the shorter one.", people.alex, 3600e3),
      ]),
      thread("t-cta", "#cta", [comment("This button should use the primary colour, it reads as secondary right now.", people.taylor, 5400e3)]),
      thread("t-revenue", "#kpi-revenue", [comment("Can we show the period these numbers cover?", people.sam, 1800e3)]),
      thread("t-chart", "#chart", [
        comment("The chart legend overlaps the last bar at 1280px.", people.taylor, 900e3),
        comment("I see it too. Moving the legend above the chart?", people.sam, 600e3),
        comment("Yes please.", people.alex, 300e3),
      ]),
      thread("t-row", "#row-3", [comment("Status pill colour doesn't match the design system.", people.sam, 240e3)]),
    ];
(window as any).qa = { writes: [] as unknown[], threads };
const json = (value: unknown) => Response.json(value);
const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input instanceof Request ? input.url : input), location.href);
  if (!url.pathname.startsWith("/api/")) return realFetch(input, init);
  const method = init?.method ?? "GET";
  const path = url.pathname.slice(5);
  await new Promise((resolve) => setTimeout(resolve, Number(params.get("latency") ?? 40)));
  if (method !== "GET") {
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    (window as any).qa.writes.push({ method, path, body });
    if (path === "threads" && method === "POST") {
      const id = `t${++seq}`;
      const first = comment(body.body, me ?? people.alex, 0);
      threads.push({ id, page: body.page, anchor: body.anchor, resolved: false, resolvedBy: null, createdAt: now, updatedAt: now, tags: body.tags ?? [], comments: [first] });
      return json({ id, commentId: first.id });
    }
    const target = threads.find((t) => path.startsWith(`threads/${t.id}`));
    if (target && path.endsWith("/comments") && method === "POST") {
      const next = comment(body.body, me ?? people.alex, 0);
      target.comments.push(next);
      return json({ id: next.id });
    }
    if (target && method === "PATCH" && path === `threads/${target.id}`) Object.assign(target, body);
    return json({ ok: true });
  }
  if (path === "me") return me ? json({ user: me }) : new Response("{}", { status: 401 });
  if (path === "config") return json({ guests: true });
  if (path === "threads") return json({ threads: structuredClone(threads), revision: seq, next: null });
  return json({});
};
const key = `palette:${location.origin}/api/:playground`;
if (me) {
  localStorage.setItem(key, "synthetic-session");
  localStorage.setItem(`${key}:user`, JSON.stringify({ token: "synthetic-session", user: me }));
} else {
  localStorage.removeItem(key);
  localStorage.removeItem(`${key}:user`);
}
if (params.get("theme")) document.documentElement.dataset.theme = params.get("theme")!;
if (!params.has("off")) (window as any).palette = initPalette({
  endpoint: `${location.origin}/api/`,
  project: "playground",
  repo: "hazem3500/palette",
  branch: "main",
  restoreOpen: false,
  ...(focus && { sidebar: "background" as const, frame: { mode: "iframe" as const, defaultMode: "transform" as const }, shortcuts: { design: "Shift+D", comments: "Shift+L" } }),
  pageRoot: document.querySelector<HTMLElement>("#app")!,
  pollInterval: 60000,
});
