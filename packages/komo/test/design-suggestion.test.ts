// @vitest-environment jsdom
// "Send as suggestion": a stable verified selector, a fenced CSS diff an agent can apply,
// and both the diff and the older "Proposed style changes" rows parse into the same cards.
import { afterEach, describe, expect, it } from "vitest";
import { cssSelector, designProposal, suggestionBody } from "../src/design-export";
import { parseDesignComment, renderDesignComment, type DesignSection } from "../src/design-comment";
// @ts-expect-error CLI modules are plain JavaScript.
import { designEditFromProse } from "../cli/design-edit.mjs";

afterEach(() => document.body.replaceChildren());
Element.prototype.scrollIntoView = () => {};
const mount = (html: string) => { document.body.innerHTML = html; };
const pick = (selector: string) => document.querySelector(selector)!;
const unique = (element: Element) => expect(document.querySelectorAll(cssSelector(element))).toHaveLength(1);

describe("stable selectors", () => {
  it("prefers an id, then test and data attributes, then classes", () => {
    mount('<main><section id="plan"><button data-testid="save" class="btn">Save</button><button data-cta="x">Go</button><a class="link primary">A</a></section></main>');
    expect(cssSelector(pick("#plan"))).toBe("#plan");
    expect(cssSelector(pick("[data-testid]"))).toBe('button[data-testid="save"]');
    expect(cssSelector(pick("[data-cta]"))).toBe('button[data-cta="x"]');
    expect(cssSelector(pick("a"))).toBe("a.link");
  });

  it("skips generated ids, hashed classes and state attributes", () => {
    mount('<div><p id=":r1:" class="css-1x2y3z is-open Card_root__a1b2c card" data-state="open">One</p><p class="css-9q8w7e">Two</p></div>');
    const [one, two] = [...document.querySelectorAll("p")];
    expect(cssSelector(one)).toBe("p.card");
    expect(cssSelector(two)).toBe("body > div > p:nth-of-type(2)");
    unique(one); unique(two);
  });

  it("is unique for identical siblings and deep trees, anchored at the nearest stable ancestor", () => {
    mount('<body><main><ul id="nav"><li><a>One</a></li><li><a>Two</a></li></ul><ul><li><a>Three</a></li><li><a>Four</a></li></ul></main></body>');
    const links = [...document.querySelectorAll("a")];
    for (const link of links) unique(link);
    expect(cssSelector(links[1])).toBe("#nav > li:nth-of-type(2) > a");
    expect(cssSelector(links[3])).toBe("body > main > ul:nth-of-type(2) > li:nth-of-type(2) > a");
  });

  it("falls back to a structural path from body, and stays put when siblings are added elsewhere", () => {
    mount("<section><div><span>a</span><span>b</span></div></section>");
    const target = pick("span:nth-of-type(2)");
    const before = cssSelector(target);
    expect(before).toBe("body > section > div > span:nth-of-type(2)");
    pick("section").append(document.createElement("aside"));
    expect(cssSelector(target)).toBe(before);
  });
});

const values = new Map([["padding", "24px"], ["color", "rgb(204, 0, 0)"]]);
const original: Record<string, string> = { padding: "16px", color: "rgb(19, 18, 19)" };

describe("suggestion body", () => {
  it("writes a rule block with - and + lines and a plain summary", () => {
    mount('<article id="card">Card</article>');
    const proposal = designProposal(pick("#card"), values, property => original[property], undefined, [])!;
    const body = suggestionBody(proposal);
    expect(body).toBe([
      "Proposed style changes (preview only)",
      "Target: #card",
      "Summary: padding 16px to 24px, color rgb(19, 18, 19) to rgb(204, 0, 0)",
      "```diff",
      "#card {",
      "-  padding: 16px;",
      "+  padding: 24px;",
      "-  color: rgb(19, 18, 19);",
      "+  color: rgb(204, 0, 0);",
      "}",
      "```",
    ].join("\n"));
    // Nothing is pasted twice: the old rows are replaced by the diff.
    expect(body).not.toContain("→");
  });

  it("keeps component context, adds only + for unset properties and leaves other sections alone", () => {
    mount('<article id="card">Card</article>');
    const props = "Proposed React prop changes (preview only)\nComponent: Card\n- tone: \"calm\" → \"bold\"";
    const proposal = designProposal(pick("#card"), new Map([["margin", "8px"]]), () => "", undefined, [props], ["Component: Card (src/card.tsx:3)"])!;
    const body = suggestionBody(proposal);
    expect(body).toContain("Component: Card (src/card.tsx:3)");
    expect(body).toContain("#card {\n+  margin: 8px;\n}");
    expect(body).not.toContain("-  margin");
    expect(body).toContain('\n\nProposed React prop changes (preview only)\nTarget: #card\nComponent: Card\n- tone: "calm" → "bold"');
  });

  it("makes one rule block per element in one suggestion", () => {
    mount('<h2 id="t">T</h2><button data-testid="cta">Go</button>');
    const body = suggestionBody([
      designProposal(pick("#t"), new Map([["font-size", "28px"]]), () => "22px", undefined, [])!,
      designProposal(pick("button"), new Map([["padding", "12px"]]), () => "8px", undefined, [])!,
    ].join("\n\n"));
    expect(body.match(/^```diff$/gm)).toHaveLength(2);
    expect(body).toContain('#t {\n-  font-size: 22px;\n+  font-size: 28px;\n}');
    expect(body).toContain('button[data-testid="cta"] {\n-  padding: 8px;\n+  padding: 12px;\n}');
    const sections = parseDesignComment(body) as DesignSection[];
    expect(sections.map(section => section.target)).toEqual(["#t", 'button[data-testid="cta"]']);
  });
});

describe("parsing both formats", () => {
  const changes = [
    { label: "padding", before: "16px", after: "24px", apply: { kind: "style", property: "padding" } },
    { label: "color", before: "rgb(19, 18, 19)", after: "rgb(204, 0, 0)", apply: { kind: "style", property: "color" } },
  ];
  const old = "Proposed style changes (preview only)\nTarget: #card\n- padding: 16px → 24px\n- color: rgb(19, 18, 19) → rgb(204, 0, 0)";

  it("reads the old rows and the new diff into the same changes", () => {
    mount('<article id="card">Card</article>');
    const [legacy] = parseDesignComment(old) as DesignSection[];
    const [fresh] = parseDesignComment(suggestionBody(old)) as DesignSection[];
    expect(legacy).toMatchObject({ target: "#card", changes });
    expect(fresh).toMatchObject({ target: "#card", changes, summary: "padding 16px to 24px, color rgb(19, 18, 19) to rgb(204, 0, 0)" });
    expect(legacy.diff).toBeUndefined();
    expect(fresh.diff).toBe("#card {\n-  padding: 16px;\n+  padding: 24px;\n-  color: rgb(19, 18, 19);\n+  color: rgb(204, 0, 0);\n}");
  });

  it("reads a diff without a Target line, with several rule blocks", () => {
    const body = "Proposed style changes (preview only)\n```diff\n.a {\n-  gap: 4px;\n+  gap: 8px;\n}\n.b {\n+  opacity: 0.5;\n}\n```";
    const sections = parseDesignComment(body) as DesignSection[];
    expect(sections.map(section => [section.target, section.changes.map(item => [item.label, item.before, item.after])])).toEqual([
      [".a", [["gap", "4px", "8px"]]], [".b", [["opacity", "(unset)", "0.5"]]],
    ]);
  });

  it("renders the diff card with Copy, the summary and coloured lines", () => {
    mount('<article id="card">Card</article>');
    const container = document.body.appendChild(document.createElement("div"));
    renderDesignComment(container, suggestionBody(old), { key: "s1", resolve: selector => (selector ? document.querySelector(selector) : null), note: (node, text) => { node.textContent = text; } });
    expect([...container.querySelectorAll(".design-diff-del")].map(node => node.textContent)).toEqual(["-  padding: 16px;", "-  color: rgb(19, 18, 19);"]);
    expect([...container.querySelectorAll(".design-diff-add")].map(node => node.textContent)).toEqual(["+  padding: 24px;", "+  color: rgb(204, 0, 0);"]);
    expect(container.querySelector(".design-summary")?.textContent).toContain("padding 16px to 24px");
    expect(container.querySelector('button[aria-label="Copy CSS diff"]')).not.toBeNull();
    // The Before/After switch previews the diff on the page.
    const after = [...container.querySelectorAll<HTMLButtonElement>(".design-toggle button")][1];
    after.click();
    expect(pick("#card").style.padding).toBe("24px");
    container.querySelectorAll<HTMLButtonElement>(".design-toggle button")[0].click();
    expect(pick("#card").style.padding).toBe("16px");
  });

  it("gives the CLI the same css changes from either format", () => {
    const edit = (body: string) => designEditFromProse(body, "#fallback")?.changes;
    const expected = [{ kind: "css", property: "padding", from: "16px", to: "24px" }, { kind: "css", property: "color", from: "rgb(19, 18, 19)", to: "rgb(204, 0, 0)" }];
    expect(edit(old)).toEqual(expected);
    expect(edit(suggestionBody(old))).toEqual(expected);
    expect(designEditFromProse(suggestionBody(old), "#x").target.selector).toBe("#card");
  });
});
