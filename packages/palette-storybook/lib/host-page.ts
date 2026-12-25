// The demo site every widget story mounts Palette on: a small revenue dashboard.
// The same ids exist in both languages, so a thread's anchor resolves either way.
import "./host-page.css";

export type Language = "en" | "ar";

const copy = {
  en: {
    brand: "Northwind",
    nav: ["Overview", "Customers", "Reports", "Settings"],
    title: "Revenue insights for every team",
    lede: "Track recurring revenue, churn and expansion across every workspace in one place.",
    export: "Export",
    cta: "New report",
    kpis: [
      ["Monthly revenue", "$84,210", "+12.4%"],
      ["Active customers", "1,284", "+3.1%"],
      ["Churn", "1.8%", "−0.4%"],
    ],
    chart: "Revenue, last 12 months",
    plan: "Plan mix",
    planRows: ["Starter 42%", "Team 38%", "Enterprise 20%"],
    head: ["Customer", "Plan", "MRR", "Status"],
    rows: [
      ["Acme Inc.", "Enterprise", "$12,400", "Active"],
      ["Globex", "Team", "$3,200", "Active"],
      ["Initech", "Team", "$2,950", "Past due"],
      ["Umbrella", "Starter", "$490", "Active"],
    ],
  },
  ar: {
    brand: "نورثويند",
    nav: ["نظرة عامة", "العملاء", "التقارير", "الإعدادات"],
    title: "رؤى الإيرادات لكل فريق",
    lede: "تابِع الإيرادات المتكررة ومعدل الإلغاء والتوسع في كل مساحات العمل من مكان واحد.",
    export: "تصدير",
    cta: "تقرير جديد",
    kpis: [
      ["الإيراد الشهري", "٨٤٬٢١٠ $", "+١٢٫٤٪"],
      ["العملاء النشطون", "١٬٢٨٤", "+٣٫١٪"],
      ["معدل الإلغاء", "١٫٨٪", "−٠٫٤٪"],
    ],
    chart: "الإيرادات، آخر ١٢ شهرًا",
    plan: "توزيع الخطط",
    planRows: ["المبتدئة ٤٢٪", "الفريق ٣٨٪", "المؤسسات ٢٠٪"],
    head: ["العميل", "الخطة", "الإيراد الشهري", "الحالة"],
    rows: [
      ["أكمي", "المؤسسات", "١٢٬٤٠٠ $", "نشط"],
      ["جلوبكس", "الفريق", "٣٬٢٠٠ $", "نشط"],
      ["إنيتك", "الفريق", "٢٬٩٥٠ $", "متأخر السداد"],
      ["أمبريلا", "المبتدئة", "٤٩٠ $", "نشط"],
    ],
  },
} as const;

const bars = [100, 120, 110, 140, 130, 150, 160, 170, 155, 180, 190, 200];

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: (Node | string)[]) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}

/** Builds the dashboard. Its root is Palette's `pageRoot`. */
export function hostPage(language: Language = "en"): HTMLElement {
  const t = copy[language];
  const root = h("div", { class: "nw-app", id: "app", lang: language, dir: language === "ar" ? "rtl" : "ltr" });
  const header = h(
    "header",
    { class: "nw-header" },
    h("b", {}, t.brand),
    h("nav", { "aria-label": "Main" }, ...t.nav.map((label) => h("a", { href: "#" }, label))),
  );
  const chart = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  chart.setAttribute("viewBox", "0 0 600 220");
  chart.setAttribute("preserveAspectRatio", "none");
  chart.setAttribute("aria-hidden", "true");
  chart.innerHTML = `<g fill="var(--nw-brand)">${bars
    .map((height, i) => `<rect x="${10 + i * 50}" y="${220 - height}" width="34" height="${height}" rx="4"/>`)
    .join("")}</g>`;
  const main = h(
    "main",
    { class: "nw-main" },
    h(
      "section",
      { class: "nw-hero" },
      h("div", {}, h("h1", { id: "hero-title" }, t.title), h("p", {}, t.lede)),
      h(
        "div",
        { class: "nw-actions" },
        h("button", { class: "nw-btn", type: "button" }, t.export),
        h("button", { class: "nw-btn primary", id: "cta", type: "button" }, t.cta),
      ),
    ),
    h(
      "section",
      { class: "nw-kpis" },
      ...t.kpis.map(([label, value, delta], i) =>
        h(
          "article",
          { class: "nw-card", id: ["kpi-revenue", "kpi-customers", "kpi-churn"][i]!, "aria-label": label },
          h("small", {}, label),
          h("strong", {}, value),
          h("em", {}, delta),
        ),
      ),
    ),
    h(
      "section",
      { class: "nw-grid" },
      h("div", { class: "nw-card", id: "chart" }, h("small", {}, t.chart), chart),
      h("div", { class: "nw-card", id: "plan" }, h("small", {}, t.plan), h("p", {}, ...t.planRows.flatMap((row, i) => (i ? [h("br"), row] : [row])))),
    ),
    h(
      "section",
      { class: "nw-card" },
      h(
        "table",
        {},
        h("thead", {}, h("tr", {}, ...t.head.map((cell) => h("th", {}, cell)))),
        h(
          "tbody",
          {},
          ...t.rows.map((row, i) =>
            h(
              "tr",
              { id: `row-${i + 1}` },
              ...row.slice(0, 3).map((cell) => h("td", {}, cell)),
              h("td", {}, h("span", { class: i === 2 ? "nw-pill warn" : "nw-pill" }, row[3]!)),
            ),
          ),
        ),
      ),
    ),
  );
  root.append(header, main);
  return root;
}
