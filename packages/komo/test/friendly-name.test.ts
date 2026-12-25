// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { friendlyName } from "../src/element-label.js";

function node(html: string) {
  document.body.innerHTML = html;
  return document.body.firstElementChild!;
}

describe("friendlyName", () => {
  it("prefers aria-label, then alt", () => {
    expect(friendlyName(node('<article id="kpi-customers" aria-label="Active customers"></article>'))).toBe("Active customers");
    expect(friendlyName(node('<img id="logo" alt="Northwind logo">'))).toBe("Northwind logo");
  });

  it("spells an id as words", () => {
    expect(friendlyName(node('<div id="kpi-customers"></div>'))).toBe("Kpi customers");
    expect(friendlyName(node('<div id="heroTitle"></div>'))).toBe("Hero title");
    expect(friendlyName(node('<div id="plan_mix"></div>'))).toBe("Plan mix");
  });

  it("gives machine-made ids and unnamed elements no name", () => {
    expect(friendlyName(node("<div></div>"))).toBe("");
    expect(friendlyName(node('<div id="a1b2c3d4e5"></div>'))).toBe("");
    expect(friendlyName(node('<div id="radix-12345"></div>'))).toBe("");
    expect(friendlyName(node('<div id="x1"></div>'))).toBe("");
    expect(friendlyName(node('<div id=":r1:"></div>'))).toBe("");
  });

  it("shortens a long label", () => {
    expect(friendlyName(node(`<div aria-label="${"word ".repeat(20)}"></div>`))).toHaveLength(40);
  });
});
