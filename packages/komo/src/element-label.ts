import { isHTMLElement } from "./frame-target.js";

const ROLES: Record<string, string> = {
  h: "Heading", a: "Link", button: "Button", img: "Image", p: "Paragraph", li: "List item", input: "Field", textarea: "Field",
};

/**
 * What a reviewer calls an element: its role and accessible name or short
 * text ("Heading “Plan”"), else the bare tag. `text` overrides the name.
 */
export function elementLabel(element: Element | null, tag = element?.localName ?? "", text?: string): string {
  const role = element?.getAttribute("role");
  const kind = role ? `${role[0].toUpperCase()}${role.slice(1)}` : ROLES[/^h[1-6]$/.test(tag) ? "h" : tag];
  const raw = (text ?? element?.getAttribute("aria-label") ?? element?.getAttribute("alt") ?? element?.textContent ?? "").replace(/\s+/g, " ").trim();
  const name = raw.length > 28 ? `${raw.slice(0, 27)}…` : raw;
  return [kind, name && `“${name}”`].filter(Boolean).join(" ") || tag || "Element";
}

export function moveElementLabel(element: Element): string {
  let text = element.getAttribute("aria-label") ?? element.getAttribute("alt");
  if (text === null && isHTMLElement(element)) {
    text = element.innerText;
    // Cards can lay out separate fields inline with CSS spacing. Keep prose runs intact.
    if (element.children.length > 1 && ![...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim())) {
      const fields = [...element.children].filter(child => child.getClientRects().length);
      if (fields.length) text = fields.map(child => isHTMLElement(child) ? child.innerText ?? child.textContent : child.textContent).join(" ");
    }
  }
  return elementLabel(element, element.localName, text ?? undefined);
}

// Wrapper names that say nothing about what an element is: primitives, slots, refs and providers.
const WRAPPER = /^(?:Primitive(?:\.\w+)?|Slot|Slottable|ForwardRef|Memo|Anonymous|Unknown|Fragment|Suspense|Presence|Context|[\w$]*\.(?:Provider|Consumer))$/;

/** A component name worth showing, or undefined for an anonymous wrapper; `ForwardRef(Card)` reads as `Card`. */
export function namedComponent(name?: string): string | undefined {
  const own = name?.trim().replace(/^(?:ForwardRef|Memo)\((.+)\)$/, "$1");
  return own && !WRAPPER.test(own) ? own : undefined;
}

/**
 * A name a reviewer would say out loud, for headings that otherwise show only a selector:
 * the element's `aria-label` or `alt`, else its id spelled as words (`kpi-customers` reads
 * "Kpi customers"). Machine-made ids (hashes, `:r1:`, long digit runs) have no name.
 */
export function friendlyName(element: Element): string {
  const own = (element.getAttribute("aria-label") ?? element.getAttribute("alt") ?? "").replace(/\s+/g, " ").trim();
  if (own) return own.length > 40 ? `${own.slice(0, 39)}…` : own;
  const id = element.id;
  if (!id || id.length > 40 || /\d{3,}|^[a-f\d]{6,}$/i.test(id) || !/^[a-z][\w-]*$/i.test(id)) return "";
  const words = id.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[-_\s]+/).filter(Boolean);
  if (!words.some((word) => /^[a-z]{3,}$/i.test(word))) return "";
  const text = words.join(" ").toLowerCase();
  return `${text[0].toUpperCase()}${text.slice(1)}`;
}
