import { applyAccent } from "./accent.js";
import type { CommentsOptions, Identity } from "./types.js";
import { iconMarkup as icons } from "./icon-markup.js";
import { isElement, isHTMLElement, onFrame } from "./frame-target.js";
export { icons };
/** Read on each use: the preference can change while the page is open. */
export const reducedMotion = () =>
  matchMedia("(prefers-reduced-motion: reduce)").matches;
export const editable = (node?: EventTarget | null) =>
  isHTMLElement(node) &&
  (node.matches("input,textarea,select") || node.isContentEditable);
/**
 * True text entry, the only place single-key shortcuts pause: a text-like input (not a
 * read-only one, nor a scrub field outside edit mode), a textarea, contenteditable, a
 * textbox role, or an open listbox or combobox. Buttons, switches, closed selects and
 * sliders keep shortcuts.
 */
// Cross-realm checks: fields inside Frame's viewport iframe belong to another window.
export const textEntry = (node?: EventTarget | null) =>
  isElement(node) &&
  ((node as HTMLElement).isContentEditable || node.localName === "textarea" ||
    node.localName === "input" && /^(text|search|number|url|email|tel|password)$/.test((node as HTMLInputElement).type) &&
      !(node as HTMLInputElement).readOnly && !node.matches("[data-scrub]:not([data-editing])") ||
    node.matches('[aria-expanded="true"]:is(select,[role=combobox])') ||
    !!node.closest('[contenteditable]:not([contenteditable="false"]),[role=textbox],[role=searchbox],[role=listbox]'));
/**
 * Events Palette stops at its shadow host (isolateEvents), so host shortcut
 * libraries and modal "outside interaction" listeners never see Palette's UI.
 * Key events are stopped only while typing in a Palette field.
 */
export const isolatedEvents =
  "pointerdown mousedown touchstart touchmove touchend click wheel focusin focusout keydown keyup keypress".split(" ");
export const isolated = (event: Event, root: Node) =>
  root instanceof ShadowRoot &&
  root.host.hasAttribute("data-isolate") &&
  (!event.type.startsWith("key") || editable(event.composedPath()[0]));
/** Window capture precedes host-dialog document capture, while feedback still receives Escape. */
export function isolateEscape(host: HTMLElement, signal: AbortSignal) {
  host.ownerDocument.defaultView?.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && event.composedPath().includes(host))
        event.preventDefault();
    },
    { capture: true, signal },
  );
}
/** Listen on document and Frame's viewport iframe, plus Palette's shadow root for the events stopped at its host. */
export function onPage<E extends Event>(
  node: Node,
  type: string,
  listener: (event: E) => void,
  options?: AddEventListenerOptions,
) {
  const root = node.getRootNode();
  document.addEventListener(type, listener as EventListener, options);
  onFrame(type, listener, options);
  root.addEventListener(
    type,
    (event) => isolated(event, root) && listener(event as E),
    options,
  );
}
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
const iconTemplates = new Map<keyof typeof icons, SVGSVGElement>();
export function icon(name: keyof typeof icons): SVGSVGElement {
  let template = iconTemplates.get(name);
  if (!template) {
    const container = document.createElement("div");
    container.innerHTML = icons[name];
    template = container.querySelector("svg")!;
    iconTemplates.set(name, template);
  }
  return template.cloneNode(true) as SVGSVGElement;
}
export function button(
  label: string,
  action: (event: MouseEvent) => void,
  className = "icon",
  glyph?: keyof typeof icons,
) {
  const node = el("button", className);
  node.type = "button";
  node.title = label;
  node.setAttribute("aria-label", label);
  if (glyph) node.append(icon(glyph));
  else node.textContent = label;
  node.addEventListener("click", action);
  return node;
}
export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
export function age(time: number) {
  // A missing or epoch-like timestamp (before 2000) has no meaningful age.
  if (!(time > 946_684_800_000)) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - time) / 60000));
  if (!minutes) return "Just now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  if (minutes < 10080) return `${Math.floor(minutes / 1440)}d`;
  const date = new Date(time);
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(date.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) });
}

type AvatarResolver = CommentsOptions["avatar"];
let resolveAvatar: AvatarResolver;
export const setAvatarResolver = (resolver: AvatarResolver) => {
  resolveAvatar = resolver;
};
/** A safe photo URL: the server's, else the host's resolver for signed-in users. */
export function avatarSrc(user: Identity) {
  let url = user.avatarUrl;
  if (url?.startsWith("data:image/jpeg;base64,")) return url;
  try {
    url ||= user.verified ? resolveAvatar?.({ id: user.id, name: user.name }) : "";
    return new URL(url!).protocol == "https:" ? url : undefined;
  } catch {
    /* Missing, malformed or a throwing resolver: keep the initial. */
  }
}
export function avatar(user: Identity) {
  const node = el("span", "avatar", initials(user.name));
  // Decoration: every control or row that shows one also names the person.
  node.setAttribute("aria-hidden", "true");
  applyAccent(node, user.accentColor);
  const src = avatarSrc(user);
  if (src) {
    const image = el("img");
    image.alt = "";
    image.referrerPolicy = "no-referrer";
    image.loading = "lazy";
    image.decoding = "async";
    image.addEventListener("error", () => image.remove(), { once: true });
    image.src = src;
    node.append(image);
  }
  return node;
}

// Google Identity branding asset: https://developers.google.com/identity/branding-guidelines
export function googleLogo() {
  const image = el("img", "google-logo");
  image.src =
    "data:image/webp;base64,UklGRjQFAABXRUJQVlA4WAoAAAAQAAAAJwAAJwAAQUxQSI0CAAABoHTbtmk7X9Da+8S2bScl207NSdEqOSnZtm3btm3b5vfdszFbu2fj3ohg4EgKE84C2NCD8w/kQEBEWWr3nnv1t/5+dnq3qhmIWEB+MEZUc+a1P4hDI46fl8ZWJDIXT7bBLglACKW1lkIC+LeiEhH3rXkWh2bGhooSX4elIOYyTvXuQgvthwD2lCbm8jv+QqhgX69U3BDfahnDbOIOv10IaZcuNQAthTJ3W7Iz5jj6MzoN5gsCsb+hkdA6xNYMdswo3yPLlwr/HRjavFLpKq1HnNIQAuvTEHfwtRzm/RWwsTpZSNnkBLA2reOkgJrFlDJ8fO4aUc8Z4zxF3Jm6wnlnluIwpOm/rRn3zILMVmFuchuFWhkk/G1IKX0tRG7Mj/bQEkP9TcTcS56bRixxNT13nJYQGv6LYiXRi1JQUuhn7BU+FCZu8915/szZHsyaW3+JFR9lzMHQKiSA+TehDJvrZHKejEkPhDz9BVprSIxw2gJIeKDx1jCdtAE/bkQBfMF816jYm9eJnbII8AcnHDcqQty26f9/+Wbia8wwhakNEuI3a+ECForcgTI23XKb/SJwJeoXP6r8hvGWf+rQfGM6PP3HLKSkOUZREtdyuPr5X0NK6XFTUJ0/Shk2zzsfPHA4PKDiD2DqTdjENW+Q+GLOG2ecB5yo7kNIs6ATKe35NT8TNtV05MpO/A9SI+IgbEs80oOHLj34/9DwlpXLVmk+YOsnWNUIrE0ZUcCprqEv2taX8F8IAEJZpTwpQsyvV8qhV1YhEt8aEPfon3bqn40Qv9sQ9+mp1D5AS4mXTSlIVp+l1MC2EhQkpfdKGF/yXDtGPOn/R+ze8pYpXGKU0P/ol/5xeX7/hnmIyNE+BABWUDgggAIAAPAOAJ0BKigAKAA+kTaYSKWioiEx0zwAsBIJbA21pDlcXfF9i+WboN9gPBWTF9CGOv+3exTxOemJ5gP1g/WD2dv2A9z28QfsB7AH7Hel97Gv7g+lM0V8ADqragG6Ogz0vxlCvZPUjEDSZ2op9gUkBcEOWCdrwbhOk59dAQKVoLQAAP3NAMEgkvVs9kbfXAegM5bkBPSXN1k2jH7J2Plxn1FO7s7IlpA3cU5ArC1OFra/mIXhFWVEMUqqsnfjfxVKSGrDsmVkICTyo2YIBjdFNBNYVopRGc06QBr8cZ+nKNW6hC7dUUR75TB1+9Sgp0K1L92yxK521mI+N543Hzgbh12IHJUQvKc76HivhKZu3w9qMAnJgNmwFL9xorCon8h3MUJUfI8dDsL5ZfUZnEuAdn+3NAoxK5e4mp9cNUjZJqQM1F5fpnWgQwaFQ+CTxS+09EqonIu8b4+geceUXX1o7SqN0WZnD8X0a/nLGc8ReHiq6TrfmYGxNYuc+RfsuT2eGflhA/eNO7QhaTIWlHi2ciPL60gHhP2pAcC7AR9iGzyjHZUQIMjs7iYRTGONVBSEtSK14cDgj654kNy/0BcnIfzOzcAF/zE3ecnV9IzmyucJi89BshKRxwHzEXG2tG+Awv+yh3FMhpA1P1acth8YbM0Cc9iuNOe0ey8z40UQFNWi/s+AKsRslRpuyUXRa9A9wYQrDRglZ2Yw2GbOHSJkBThgt5YlyZNeSYJe+0174VXupofopvOuBCZXJ5SfN37x2FOB89X32mkFNZOmgKJjrkzLEYp3bgZX0Zke/UAQtn7cnF6HzSA0/X1/y74SOaLSXGk+bNr5NwH/sZbVdf0IAAA=";
  image.alt = "";
  image.width = image.height = 18;
  return image;
}

/** Closes a modal dialog when a press and its release both land on the backdrop outside its box. */
export function closeOnBackdrop(dialog: HTMLDialogElement, finish: () => void, signal: AbortSignal): void {
  let outside = false;
  const beyond = (event: MouseEvent) => {
    const box = dialog.getBoundingClientRect();
    return event.target === dialog && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom);
  };
  dialog.addEventListener("pointerdown", (event) => (outside = beyond(event)), { signal });
  dialog.addEventListener("click", (event) => outside && beyond(event) && finish(), { signal });
}
