import { handleKeys } from './design-handle-keys.js';
import { clientPoint, isHTMLElement, onFrame, screenRect, toScreen } from './frame-target.js';
import { changePreviewStyles, holdPreviewStyles, inlineStyleSnapshot } from './design-preview.js';
import { frameClip, handleHeld, viewBounds } from './design-hold.js';
import type { DesignTarget } from './design-target.js';
import type { DesignModeOptions } from './design-mode.js';
import { readPinned, readPins, touchZones } from './design-zones.js';

type Hooks = {
  signal: AbortSignal;
  options: Pick<DesignModeOptions, 'root' | 'host' | 'bounds'>;
  selected(): DesignTarget | null;
  /** The element under the pointer, as Design mode's canvas tracks it. */
  hovered(): DesignTarget | null;
  enabled(): boolean;
  before(): boolean;
  remember(element: DesignTarget, property: string): void;
  track(element: DesignTarget, property: string): void;
  tokens(): typeof import('./react-props-panel.js') | null;
  history: unknown[];
  update(): void;
  /** Refreshes only the fields for these properties. */
  refresh(properties: ReadonlySet<string>): void;
  /** A held handle resized the element: redraw its outline and frame from `rect`, in this frame. */
  follow(rect: DOMRect): void;
  /** Selects the element at this point, as a tap on the canvas does. */
  pick(x: number, y: number): void;
};

type Side = 'top' | 'right' | 'bottom' | 'left';
type Kind = 'padding' | 'margin';
const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];
const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
const num = (value: string) => parseFloat(value) || 0;
const round = (value: number) => Math.round(value * 10) / 10;
const prop = (kind: Kind, side: Side) => `${kind}-${side}`;
// Fine pointers get 16px handle hit areas and coarse ones 44px; a handle's centre sits half a hit area off the edge.
const FINE = 16, COARSE = 44, STEP = 4;
// A resize dot keeps this much clear around it on a phone.
const HALO = 12;

const styles = `.design-spacing{--sp-pad:#c3b4eb;--sp-mar:#abb5ca;--sp-guide:#a89ad0;--sp-edge:#1c1c1c;position:fixed;inset:0;pointer-events:none;z-index:2;contain:layout style}
:host(.light) .design-spacing{--sp-pad:#7658af;--sp-mar:#586782;--sp-guide:#7658af;--sp-edge:#fff}
.design-spacing[hidden],.design-spacing [hidden]{display:none}
.design-spacing__route[hidden]{display:none}
:host(.design-active[data-palette-overlays-hidden]) .design-spacing{visibility:hidden}
.design-spacing>*{position:fixed;left:0;top:0;box-sizing:border-box;transform-origin:0 0;will-change:transform}
.design-spacing__band{width:1px;height:1px}
.design-spacing__band[data-kind=padding]{background:color-mix(in oklab,var(--sp-pad) 16%,transparent)}
.design-spacing__band[data-kind=margin]{background:color-mix(in oklab,var(--sp-mar) 12%,transparent)}
.design-spacing__link{width:1px;height:1px;background:var(--sp-mar);opacity:.7}.design-spacing__link[data-kind=padding]{background:var(--sp-pad)}
.design-spacing__line{width:1px;height:1px;background:var(--sp-guide)}
.design-spacing__label{box-sizing:border-box;min-width:var(--w,0);text-align:center;padding:1px 5px;border-radius:4px;font:600 10px/14px system-ui,sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap;background:#1c1c1ce6;color:#fff;box-shadow:0 0 0 1px #ffffff40}
:host(.light) .design-spacing__label{background:#fffffff2;color:#1c1c1c;box-shadow:0 0 0 1px #00000026}
.design-spacing__label[data-kind=padding]{color:var(--sp-pad)}.design-spacing__label[data-kind=margin]{color:var(--sp-mar)}
.design-spacing__label[data-kind=measure]{box-shadow:0 0 0 1px var(--sp-guide)}
.design-spacing__route{pointer-events:auto;display:inline-flex;align-items:center;gap:6px;min-width:44px;min-height:44px;padding:0 14px 0 12px;border:0;border-radius:22px;background:#1c1c1cf2;box-shadow:0 0 0 1px #ffffff26,0 4px 14px #0000004d;color:#eee;font:500 12px system-ui,sans-serif;white-space:nowrap;--hue:var(--sp-mar,#abb5ca)}
.design-spacing__route[data-kind=padding]{--hue:var(--sp-pad,#c3b4eb)}
.design-spacing__route>*{pointer-events:none}
/* The pill's rounded corners press the chip too, so every point of its 44px box is its own. */
.design-spacing__route::after{content:'';position:absolute;inset:0}
.design-spacing__route svg{flex:none;width:16px;height:16px;color:var(--hue)}
:host(.light) .design-spacing__route{background:#fffffff2;color:#1c1c1c;box-shadow:0 0 0 1px #00000026,0 4px 14px #0000001f}
/* In the sheet's header the chip is an icon button like fold and close. */
.design-inspector .design-inspector__heading>.design-spacing__route{position:relative;flex:none;min-width:28px;height:28px;min-height:0;padding:0;border-radius:7px;background:none;box-shadow:none;justify-content:center}
.design-inspector .design-inspector__heading>.design-spacing__route>span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
/* A finger gets the full 44px height; the width stays at 28px so the element's name keeps its room. */
/* The other 16px of width is an invisible extension toward the name, never over the fold or close buttons beside it. */
@media (pointer:coarse){.design-inspector .design-inspector__heading>.design-spacing__route{height:44px}.design-inspector .design-inspector__heading>.design-spacing__route::before{content:'';position:absolute;inset:0 0 0 -16px}.design-inspector .design-inspector__heading>.design-spacing__route~.design-spacing__route::before{left:-2px}}
@media (hover:hover) and (pointer:fine){.design-inspector .design-inspector__heading>.design-spacing__route:hover{background:#161616}}
.design-spacing__handle{pointer-events:auto;touch-action:none;width:var(--hit);height:var(--hit)}
.design-spacing__handle::after{content:'';position:absolute;left:50%;top:50%;translate:-50% -50%;border-radius:2px;background:var(--hue);box-shadow:0 0 0 1px var(--sp-edge)}
.design-spacing__handle[data-side=top]::after,.design-spacing__handle[data-side=bottom]::after{width:14px;height:3px}
.design-spacing__handle[data-side=left]::after,.design-spacing__handle[data-side=right]::after{width:3px;height:14px}
.design-spacing:not([data-touch]) .design-spacing__handle[data-kind=margin]:is([data-side=top],[data-side=bottom]){height:8px}.design-spacing:not([data-touch]) .design-spacing__handle[data-kind=margin]:is([data-side=left],[data-side=right]){width:8px}
.design-spacing:not([data-touch]) .design-spacing__handle[data-kind=margin][data-side=bottom]{margin-top:8px}.design-spacing:not([data-touch]) .design-spacing__handle[data-kind=margin][data-side=right]{margin-left:8px}
.design-spacing:not([data-touch]) .design-spacing__handle[data-kind=margin][data-side=top]::after{top:100%}.design-spacing:not([data-touch]) .design-spacing__handle[data-kind=margin][data-side=left]::after{left:100%}
.design-spacing:not([data-touch]) .design-spacing__handle[data-kind=margin][data-side=bottom]::after{top:0}.design-spacing:not([data-touch]) .design-spacing__handle[data-kind=margin][data-side=right]::after{left:0}
.design-spacing__handle[data-kind=padding]{--hue:var(--sp-pad)}.design-spacing__handle[data-kind=margin]{--hue:var(--sp-mar)}
.design-spacing__handle[data-side=top],.design-spacing__handle[data-side=bottom]{cursor:ns-resize}
.design-spacing__handle[data-side=left],.design-spacing__handle[data-side=right]{cursor:ew-resize}
.design-spacing__handle[data-all]::after{width:9px;height:9px}
.design-spacing__handle:focus-visible{outline:none}.design-spacing__handle:is(:focus-visible,[data-active])::after{box-shadow:0 0 0 2px var(--sp-edge),0 0 0 4px var(--hue)}
.design-spacing[data-dragging] .design-spacing__line,.design-spacing[data-dragging] .design-spacing__label[data-kind=measure]{display:none}
.design-spacing[data-dragging] .design-spacing__handle:not([data-active]){opacity:.35}`;

/** Where one paint put each handle, its line and the all-sides handle; a drag replays it instead of searching again. */
type Layout = {
  element: Element;
  slots: Array<[HTMLElement, number, number, number, number]>;
  joins: Array<[Side, [number, number]]>;
  all?: HTMLElement;
};

type Drag = {
  element: DesignTarget; kind: Kind; side: Side; pointer: number; source: Element; all: boolean;
  x: number; y: number; start: Record<Side, number>; scale: number; min: number;
  before: Map<string, ReturnType<typeof inlineStyleSnapshot>>;
  values: Map<string, string>;
  release?: () => void;
};

export function bindSpacing(hooks: Hooks) {
  const root = hooks.options.root;
  const style = document.createElement('style');
  style.textContent = styles;
  const surface = document.createElement('div');
  surface.className = 'design-spacing';
  surface.hidden = true;
  const make = (className: string, data: Record<string, string> = {}) => {
    const node = surface.appendChild(Object.assign(document.createElement('div'), { className: `design-spacing__${className}` }));
    Object.assign(node.dataset, data);
    node.hidden = true;
    if (className !== 'handle') node.setAttribute('aria-hidden', 'true');
    return node;
  };
  const bands = (['margin', 'padding'] as Kind[]).flatMap(kind => SIDES.map(side => ({ kind, side, node: make('band', { kind, side }) })));
  const lines = Array.from({ length: 6 }, () => make('line'));
  const tags = Array.from({ length: 6 }, () => make('label', { kind: 'measure' }));
  const links = Object.fromEntries((['margin', 'padding'] as Kind[]).flatMap(kind => SIDES.map(side => [`${kind}-${side}`, make('link', { kind })]))) as Record<string, HTMLElement>;
  const values = (['margin', 'padding'] as Kind[]).flatMap(kind => SIDES.map(side => ({ kind, side, node: make('label', { kind, side }) })));
  const handles = (['margin', 'padding'] as Kind[]).flatMap(kind => SIDES.map(side => ({ kind, side, node: make('handle', { kind, side }) })));
  // A margin or padding handle a phone has no clear spot for is still reachable: a chip opens that kind's fields one side at a time.
  // Margin: a solid box inside a dashed edge; padding: a dashed box inside a solid edge.
  const glyph: Record<Kind, string> = {
    margin: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><rect x="1.5" y="1.5" width="13" height="13" rx="2" stroke-dasharray="2 2"/><rect x="5" y="5" width="6" height="6" rx="1" fill="currentColor" stroke="none"/></svg>',
    padding: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><rect x="1.5" y="1.5" width="13" height="13" rx="2"/><rect x="5" y="5" width="6" height="6" rx="1" stroke-dasharray="2 1.5"/></svg>',
  };
  const chip = (kind: Kind, text: string, label: string) => {
    const node = surface.appendChild(Object.assign(document.createElement('button'), { type: 'button', className: 'design-spacing__route' }));
    node.innerHTML = glyph[kind] + `<span>${text}</span>`;
    node.dataset.kind = kind;
    node.setAttribute('aria-label', label);
    node.hidden = true;
    // The chip appears under the tap that selected the box; that tap's own click must not press it.
    const chipped = { node, at: 0 };
    node.addEventListener('click', () => performance.now() - chipped.at > 400 && node.dispatchEvent(new CustomEvent(`palette-${kind}-sides`, { bubbles: true, composed: true })));
    return chipped;
  };
  const chips: Record<Kind, ReturnType<typeof chip>> = { margin: chip('margin', 'Margins', 'Edit margins on each side'), padding: chip('padding', 'Padding', 'Edit padding on each side') };
  let seen: Rect | undefined, read: DOMRect | undefined;
  // The resize areas, comment pins and fixed bars of the last touch pass: the chip keeps clear of them.
  let avoid: Array<[number, number, number, number]> = [];
  root.append(style, surface);
  const rove = handleKeys(hooks);

  const fingers = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)') : undefined;
  const coarse = () => !!fingers?.matches;
  // A finger or a pen never hovers, so neither draws distance guides to the element under it.
  let touch = false, pen = false, alt = false;
  let drag: Drag | undefined;
  // The handle under the pointer; only its value, or the dragged one's, shows.
  let hot: HTMLElement | undefined;
  let frame = 0;
  // Between a pointer's release and the full redraw after its frame: the release still to run on teardown.
  let settling = 0, unheld: (() => void) | undefined;
  // Handle placement is kept while a drag lasts and redone on release.
  let frozen: Layout | undefined;
  // The handles' places as last drawn, which a drag starting on them keeps.
  let laid: Layout | undefined;
  let scales: { el: Element; sx: number; sy: number } | undefined;
  const controller = new AbortController();
  const signal = AbortSignal.any ? AbortSignal.any([controller.signal, hooks.signal]) : controller.signal;

  // The range a focused handle reports, fixed when focus arrives so End and the arrows share it until focus leaves.
  const ranges = new Map<HTMLElement, [number, number]>();
  const rangeOf = (kind: Kind, now: number): [number, number] => [kind === 'margin' && now < 0 ? Math.min(now * 2, now - 100) : 0, Math.max(now * 2, now + 100)];
  let unplaced = new Set<HTMLElement>();
  // The combined padding handle found no clear spot this pass.
  let noRoom = false;
  const place = (node: HTMLElement, x: number, y: number, w = 1, h = 1) => {
    unplaced.delete(node);
    node.hidden = false;
    node.style.transform = `translate(${x}px,${y}px) scale(${w},${h})`;
  };
  const centre = (node: HTMLElement, x: number, y: number) => {
    node.hidden = false;
    node.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%)`;
  };
  const sides = (css: CSSStyleDeclaration, kind: string, suffix = '') => SIDES.map(side => num(css.getPropertyValue(`${kind}-${side}${suffix}`))) as [number, number, number, number];

  function reset() {
    for (const { node } of [...bands, ...values]) node.hidden = true;
    for (const node of Object.values(links)) node.hidden = true;
    for (const node of [...lines, ...tags]) node.hidden = true;
  }

  /** Every line of text on the page in screen pixels (and whether it is the selection's own), read in one pass; the comment pins as boxes. */
  function readText(el: Element, vw: number, vh: number) {
    const doc = el.ownerDocument, view = doc.defaultView, texts: Array<[number, number, number, number]> = [], own: Array<[number, number, number, number]> = [];
    if (!doc.body || !doc.createRange().getClientRects) return { texts, own };
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT), range = doc.createRange();
    let node = walker.nextNode();
    for (let seen = 0; node && seen < 4000; node = walker.nextNode(), seen++) {
      const parent = node.parentElement;
      if (!node.nodeValue?.trim() || !parent || hooks.options.host.contains(node) || parent.closest('script,style,noscript,textarea,[hidden]')) continue;
      range.selectNodeContents(node);
      const mine = el.contains(node);
      for (const part of range.getClientRects()) {
        if (part.width < 1 || part.height < 1) continue;
        const box = toScreen(part, view);
        if (box.right < 0 || box.bottom < 0 || box.left > vw || box.top > vh) continue;
        const item: [number, number, number, number] = [box.left, box.top, box.right, box.bottom];
        texts.push(item);
        if (mine) own.push(item);
      }
    }
    return { texts, own };
  }
  // Pins keep a 6px gap from a handle.
  const readSpacingPins = () => readPins(root, 6);
  // What a placement reads off the page is read once per selection and again only after a scroll, a resize or a page change (never mid-drag).
  let obstacles: { el: Element; vw: number; vh: number; texts: Array<[number, number, number, number]>; own: Array<[number, number, number, number]>; pins: Array<[number, number, number, number]>; pinned: Array<[number, number, number, number]> } | undefined;
  const stale = () => { if (!drag) obstacles = undefined; };
  const obstaclesFor = (el: Element, vw: number, vh: number) => {
    if (drag && obstacles?.el === el) return obstacles;
    if (!obstacles || obstacles.el !== el || obstacles.vw !== vw || obstacles.vh !== vh) obstacles = { el, vw, vh, ...readText(el, vw, vh), pins: readSpacingPins(), pinned: readPinned(el, hooks.options.host, vw, vh) };
    return obstacles;
  };

  /** The box a guide measures against, or null: another hovered element, else the selection's parent while Alt is held. */
  function reference(element: DesignTarget) {
    // A finger or pen has no hover, and a tap is not a request to measure.
    if (touch || pen) return null;
    const over = hooks.hovered();
    const inside = !over || over === element || element.contains(over);
    if (!inside && over!.isConnected) return over!;
    if (!inside || !alt) return null;
    let parent = element.parentElement;
    while (parent && getComputedStyle(parent).display === 'contents') parent = parent.parentElement;
    return parent;
  }

  type Rect = { left: number; top: number; right: number; bottom: number };
  const clip = (rect: DOMRect, vw = document.documentElement.clientWidth || innerWidth, vh = document.documentElement.clientHeight || innerHeight): Rect => ({
    left: Math.max(rect.left, 0), top: Math.max(rect.top, 0), right: Math.min(rect.right, vw), bottom: Math.min(rect.bottom, vh),
  });
  const within = (inner: Rect, outer: Rect) => inner.left >= outer.left - 0.5 && inner.right <= outer.right + 0.5 && inner.top >= outer.top - 0.5 && inner.bottom <= outer.bottom + 0.5;

  /** Red measurements between two boxes in screen pixels; text is in the selection's CSS pixels. */
  function measure(a: Rect, b: Rect, sx: number, sy: number) {
    const out: Array<{ x1: number; y1: number; x2: number; y2: number; text: string }> = [];
    const mid = (lo: number, hi: number) => (lo + hi) / 2;
    const horizontal = (x1: number, x2: number, y: number) => x2 - x1 > 0.5 && out.push({ x1, y1: y, x2, y2: y, text: String(round((x2 - x1) / sx)) });
    const vertical = (y1: number, y2: number, x: number) => y2 - y1 > 0.5 && out.push({ x1: x, y1, x2: x, y2, text: String(round((y2 - y1) / sy)) });
    if (within(a, b) || within(b, a)) {
      const [inner, outer] = within(a, b) ? [a, b] : [b, a];
      const cx = mid(inner.left, inner.right), cy = mid(inner.top, inner.bottom);
      horizontal(outer.left, inner.left, cy); horizontal(inner.right, outer.right, cy);
      vertical(outer.top, inner.top, cx); vertical(inner.bottom, outer.bottom, cx);
      return out;
    }
    const overlapY = Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top), overlapX = Math.min(a.right, b.right) > Math.max(a.left, b.left);
    const y = overlapY ? mid(Math.max(a.top, b.top), Math.min(a.bottom, b.bottom)) : mid(a.top, a.bottom);
    const x = overlapX ? mid(Math.max(a.left, b.left), Math.min(a.right, b.right)) : mid(a.left, a.right);
    if (a.right <= b.left) horizontal(a.right, b.left, y); else if (b.right <= a.left) horizontal(b.right, a.left, y);
    if (a.bottom <= b.top) vertical(a.bottom, b.top, x); else if (b.bottom <= a.top) vertical(b.bottom, a.top, x);
    return out;
  }

  /** One pass a frame: a held handle's latest value is written, the page is read once, then every overlay moves by transform. */
  function draw() {
    // Written before `frame` clears, so the write's own redraw request is this pass.
    flush();
    frame = 0;
    // A handle stays shown through the pass unless it goes unplaced, so layout never sees a focused one hidden and drops its focus.
    unplaced = new Set(handles.map(h => h.node));
    noRoom = false;
    seen = read = undefined;
    try { paint(); if (drag && read) hooks.follow(read); } finally {
      const box = seen as Rect | undefined;
      for (const node of unplaced) node.hidden = true;
      // On a phone, a side with no spot to hold its handle gets a chip, mid-box where no handle sits.
      // A drag keeps the chips away: they would jump onto the card under the finger.
      const wanted: Record<Kind, boolean> = {
        margin: touch && !drag && !!box && handles.some(h => h.kind === 'margin' && unplaced.has(h.node)),
        padding: touch && !drag && !!box && noRoom,
      };
      const kept: Array<[number, number, number, number]> = [];
      for (const kind of ['margin', 'padding'] as Kind[]) {
        const entry = chips[kind], route = entry.node;
        if (wanted[kind] && route.hidden) entry.at = performance.now();
        route.hidden = !wanted[kind];
        if (!wanted[kind] || !box) continue;
        const vw = document.documentElement.clientWidth || innerWidth, vh = document.documentElement.clientHeight || innerHeight, w = route.offsetWidth || 88;
        const centre = Math.min(Math.max((box.left + box.right) / 2 - w / 2, 8), vw - w - 8);
        // Mid-box on a card with room between its padding handles, else under or above it: the first spot clear of every handle shown.
        const roomy = box.bottom - box.top >= 160 && box.right - box.left >= w + 120;
        // A chip never sits on page text, a button or link, a comment pin or a pinned bar; with no clear spot the sheet's own fields stand in.
        const page = obstaclesFor(hooks.selected()!, vw, vh), doc = hooks.selected()!.ownerDocument;
        const clickable = [...doc.querySelectorAll<HTMLElement>('a[href],button,input,select,textarea,summary,[role=button],[role=link],[onclick]')]
          .filter(node => !hooks.options.host.contains(node)).map(node => node.getBoundingClientRect())
          .filter(r => r.width && r.height && r.bottom > 0 && r.top < vh).map(r => [r.left, r.top, r.right, r.bottom] as [number, number, number, number]);
        const shown = [...handles.filter(h => !unplaced.has(h.node)).map(h => { const r = h.node.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom] as [number, number, number, number]; }), ...avoid, ...page.texts, ...page.own, ...clickable, ...kept];
        // A chip stays on the selected element's own edge: never over a neighbouring card or section.
        const own = (px: number, py: number) => {
          const hit = doc === document ? doc.elementsFromPoint(px, py).find(node => !hooks.options.host.contains(node)) : undefined;
          return !hit || doc !== document || hit.contains(hooks.selected()!) || hooks.selected()!.contains(hit);
        };
        const free = (x: number, top: number) => !shown.some(other => x - 4 < other[2] && other[0] < x + w + 4 && top - 4 < other[3] && other[1] < top + 48)
          && [[x + 4, top + 4], [x + w - 4, top + 4], [x + w / 2, top + 24], [x + 4, top + 44], [x + w - 4, top + 44]].every(([px, py]) => own(px, py));
        const spots = [...(roomy ? [(box.top + box.bottom) / 2 - 22] : []), box.bottom - 56, box.bottom + 8, box.top - 56]
          .map(top => Math.min(Math.max(top, 8), vh - 52));
        // A spot also has to be the chip's own on every point of it: the sheet, a pin or a handle drawn above it rules it out.
        if (route.parentElement !== surface) surface.append(route);
        const reachable = (x: number, top: number) => {
          route.style.transform = `translate(${Math.round(x)}px,${Math.round(top)}px)`;
          const scope = hooks.options.root;
          if (!('elementFromPoint' in scope)) return true;
          const at = route.getBoundingClientRect();
          return [[.08, .12], [.92, .12], [.5, .12], [.08, .5], [.5, .5], [.92, .5], [.08, .88], [.5, .88], [.92, .88]]
            .every(([fx, fy]) => scope.elementFromPoint(at.left + at.width * fx, at.top + at.height * fy) === route);
        };
        // When the canvas has no local spot, keep the fields one tap away.
        const header = hooks.options.root.querySelector<HTMLElement>('.design-inspector[aria-hidden="false"] .design-inspector__heading');
        const local = spots.find(top => free(centre, top) && reachable(centre, top));
        if (local !== undefined) kept.push([centre, local, centre + w, local + 44]);
        else if (header) {
          header.insertBefore(route, header.querySelector('.design-inspector__close'));
          route.style.transform = 'none';
        } else {
          const toolbar = hooks.options.root.querySelector('.toolbar')?.getBoundingClientRect();
          const bottom = (toolbar?.top || vh - 8) - 48;
          const xs = kind === 'margin' ? [8, vw - w - 8] : [vw - w - 8, 8];
          const fallback = xs.find(x => reachable(x, bottom));
          route.hidden = fallback === undefined;
          if (fallback !== undefined) kept.push([fallback, bottom, fallback + w, bottom + 44]);
        }
      }
      // Mid-hold the handles stay put, so their tab stops need no re-read.
      if (!drag) rove.sync();
    }
  }

  function paint() {
    const element = hooks.selected();
    const visible = hooks.enabled() && !hooks.before() && !!element?.isConnected && isHTMLElement(element);
    // Every read comes before the first write, so a frame lays the page out once.
    const el = element as HTMLElement;
    const rect = visible ? screenRect(el) : undefined;
    const css = visible ? getComputedStyle(el) : undefined;
    const vw = document.documentElement.clientWidth || innerWidth, vh = document.documentElement.clientHeight || innerHeight, narrow = innerWidth <= 520;
    const bounds = visible ? hooks.options.bounds?.(el) : undefined;
    // The outline and geometry frame that follow a held handle reuse these bounds.
    if (drag && !bounds) viewBounds();
    // A computed style is live, so its values are copied out before the overlay's own writes would make it recompute.
    const shown = !!css && css.display !== 'none';
    const pad = shown ? sides(css!, 'padding') : [0, 0, 0, 0], mar = shown ? sides(css!, 'margin') : [0, 0, 0, 0], border = shown ? sides(css!, 'border', '-width') : [0, 0, 0, 0];
    // The page's zoom does not change mid-drag, so its first frame's ratio serves the rest.
    const ratio = !rect ? undefined : drag && scales?.el === el ? scales : (scales = { el, sx: el.offsetWidth ? rect.width / el.offsetWidth : 1, sy: el.offsetHeight ? rect.height / el.offsetHeight : 1 });
    reset();
    surface.hidden = !visible;
    surface.toggleAttribute('data-touch', touch);
    if (!drag) surface.style.clipPath = frameClip(bounds);
    if (!visible) { if (drag) finish(true); return; }
    if (!rect || !ratio || !rect.width || !rect.height || !shown) return;
    if (bounds && (rect.right <= bounds.left || rect.left >= bounds.right || rect.bottom <= bounds.top || rect.top >= bounds.bottom)) return;
    const { sx, sy } = ratio;
    const dpr = devicePixelRatio || 1, whole = (value: number) => Math.round(value * dpr) / dpr;
    const L = whole(rect.left), T = whole(rect.top), R = whole(rect.right), B = whole(rect.bottom);
    seen = clip(rect, vw, vh);
    read = rect;
    const iL = L + border[3] * sx, iT = T + border[0] * sy, iR = R - border[1] * sx, iB = B - border[2] * sy;
    const scale = (side: Side) => side === 'top' || side === 'bottom' ? sy : sx;
    const index = (side: Side) => SIDES.indexOf(side);
    const hit = touch ? COARSE : FINE, half = hit / 2;
    const at = (kind: Kind, side: Side) => (kind === 'padding' ? pad : mar)[index(side)];
    const frames = { padding: { L: iL, T: iT, R: iR, B: iB }, margin: { L, T, R, B } };
    const bandRects: Record<Kind, Record<Side, [number, number, number, number]>> = {
      padding: {
        top: [iL, iT, iR - iL, pad[0] * sy],
        bottom: [iL, iB - pad[2] * sy, iR - iL, pad[2] * sy],
        left: [iL, iT + pad[0] * sy, pad[3] * sx, Math.max(0, iB - iT - (pad[0] + pad[2]) * sy)],
        right: [iR - pad[1] * sx, iT + pad[0] * sy, pad[1] * sx, Math.max(0, iB - iT - (pad[0] + pad[2]) * sy)],
      },
      margin: {
        top: [L - mar[3] * sx, T - mar[0] * sy, R - L + (mar[1] + mar[3]) * sx, mar[0] * sy],
        bottom: [L - mar[3] * sx, B, R - L + (mar[1] + mar[3]) * sx, mar[2] * sy],
        left: [L - mar[3] * sx, T, mar[3] * sx, B - T],
        right: [R, T, mar[1] * sx, B - T],
      },
    };
    for (const { kind, side, node } of bands) {
      const [x, y, w, h] = bandRects[kind][side];
      if (w > 0 && h > 0) place(node, x, y, w, h);
    }
    const spots = new Map<HTMLElement, [number, number]>();
    const replay = drag && frozen?.element === el ? frozen : undefined;
    const fresh: Layout = { element: el, slots: [], joins: [] };
    const put = (node: HTMLElement, px: number, py: number, sx: number, sy: number) => {
      if (bounds && !within({ left: px, top: py, right: px + hit, bottom: py + hit }, bounds)) return;
      place(node, px, py);
      spots.set(node, [sx, sy]);
      fresh.slots.push([node, px, py, sx, sy]);
    };
    // A handle pushed off its edge keeps a short line back to it.
    const join = (side: Side, kind: Kind, from: [number, number], to: [number, number]) => {
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
      if (length <= half + 1) return;
      const link = links[`${kind}-${side}`];
      link.hidden = false;
      fresh.joins.push([side, to]);
      link.style.transform = `translate(${from[0]}px,${from[1]}px) rotate(${Math.atan2(to[1] - from[1], to[0] - from[0])}rad) scale(${length},1)`;
    };
    const mark = (node: HTMLElement, x: number, y: number) => put(node, whole(x - half), whole(y - half), x, y);
    const lineStart = (side: Side, spot: [number, number]): [number, number] => side === 'left' ? [L, spot[1]] : side === 'right' ? [R, spot[1]] : side === 'top' ? [spot[0], T] : [spot[0], B];
    if (!replay) for (const { node } of handles) { node.style.setProperty('--hit', `${hit}px`); node.toggleAttribute('data-all', false); }
    if (replay) {
      // Mid-drag the handles stay in their slots; only the dragged value, the outline and the readout follow.
      for (const [node, px, py, sx, sy] of replay.slots) put(node, px, py, sx, sy);
      for (const [side, spot] of replay.joins) join(side, 'margin', lineStart(side, spot), spot);
      if (replay.all) { replay.all.toggleAttribute('data-all', true); fresh.all = replay.all; }
    } else if (touch) {
      // A finger's 44px areas sit as near their own side as they can: clear of each other and of the resize zones when there is room,
      // and over a small box's zones (never another handle's centre) when there is not.
      type Box = [number, number, number, number];
      const w = R - L, h = B - T, small = Math.min(w, h) < 60;
      // The page's text and the comment pins, read once: a margin handle keeps off both, and so does its line.
      const { texts, own: inner, pins, pinned } = obstaclesFor(el, vw, vh);
      const textHeight = inner.length ? Math.max(...inner.map(t => t[3])) - Math.min(...inner.map(t => t[1])) : 0;
      let strict = true;
      // Where the geometry layer draws its resize areas and their dots, as it does.
      const { left, top, right, bottom } = bounds ?? { left: 0, top: 0, right: vw, bottom: vh };
      const { zones: drawn } = touchZones(L, T, R, B, { left, top, right, bottom });
      const zones: Box[] = Object.values(drawn), placed: Box[] = [];
      avoid = [...zones, ...pins, ...pinned];
      const dots: [number, number][] = Object.keys(drawn).map(name => {
        const x = name.includes('w') ? L : name.includes('e') ? R : (L + R) / 2, y = name.includes('n') ? T : name.includes('s') ? B : (T + B) / 2;
        return [x, y] as [number, number];
      });
      const meets = (a: Box, b: Box) => a[0] < b[2] - 0.5 && b[0] < a[2] - 0.5 && a[1] < b[3] - 0.5 && b[1] < a[3] - 0.5;
      const inside = (x: number, y: number, b: Box) => x > b[0] && x < b[2] && y > b[1] && y < b[3];
      const clampX = (x: number) => Math.min(Math.max(x, left + 4 + half), right - 4 - half);
      const clampY = (y: number) => Math.min(Math.max(y, top + 4 + half), bottom - 4 - half);
      /** The cost of a handle centred here, or undefined when it may not go: its centre stays on it, and `loose` lets areas overlap. */
      const price = (x: number, y: number, loose: boolean, bleed = small, halo = HALO): number | undefined => {
        const area: Box = [x - half, y - half, x + half, y + half];
        let cost = 0;
        // A resize dot is never under a spacing handle, whatever else gives.
        for (const [dx, dy] of dots) if (meets(area, [dx - halo, dy - halo, dx + halo, dy + halo])) return;
        for (const other of placed) {
          const cx = (other[0] + other[2]) / 2, cy = (other[1] + other[3]) / 2;
          if (inside(x, y, other) || inside(cx, cy, area)) return;
          if (meets(area, other)) { if (!loose) return; cost += 40; }
        }
        // Another handle's area may be shared when nothing else fits; a resize area may be, only on a box too small to clear them.
        for (const zoneBox of zones) {
          // Clear of a resize area by a pixel; on a box too small to clear them all, the least overlap wins.
          const wide: Box = [area[0] - 1, area[1] - 1, area[2] + 1, area[3] + 1];
          if (!meets(wide, zoneBox)) continue;
          if (!bleed || !loose) return;
          cost += Math.min(60, (Math.min(area[2], zoneBox[2]) - Math.max(area[0], zoneBox[0])) * (Math.min(area[3], zoneBox[3]) - Math.max(area[1], zoneBox[1])) / 10);
        }
        return cost;
      };
      const find = (kind: Kind, side: Side, value: number, loose: boolean, centred = false, bleed?: boolean): [number, number] | undefined => {
        const f = frames[kind], across = side === 'top' || side === 'bottom';
        const edge = side === 'left' ? f.L : side === 'right' ? f.R : side === 'top' ? f.T : f.B;
        const mid = across ? (f.L + f.R) / 2 : (f.T + f.B) / 2;
        let best: [number, number] | undefined, least = Infinity;
        // A margin handle sits outside its box and level with its side, so its line is straight and never crosses the box.
        const sign = (side === 'left' || side === 'top' ? -1 : 1) * (kind === 'padding' ? -1 : 1);
        const natural = Math.max(value / 2, half);
        for (let along = centred ? 0 : -176; along <= (centred ? 0 : 176); along += 11) {
          // A small box keeps each margin handle level with its side, however clear a spot further along may be.
          if (small && kind === 'margin' && Math.abs(along) > 24) continue;
          const level = across ? clampX(mid + along) : clampY(mid + along);
          if (level < (across ? L : T) || level > (across ? R : B)) continue;
          let previous: number | undefined;
          for (let depth = natural; depth <= natural + 110; depth += 4) {
            const offset = (across ? clampY : clampX)(edge + sign * depth);
            // Deeper slots that clamp to the same point can only cost more.
            if (offset === previous) continue;
            previous = offset;
            const x = across ? level : offset, y = across ? offset : level;
            if (kind === 'padding' ? x < L || x > R || y < T || y > B
              : x >= L - 0.5 && x <= R + 0.5 && y >= T - 0.5 && y <= B + 0.5) continue;
            let extra = price(x, y, loose, bleed);
            if (extra === undefined) continue;
            if (kind === 'margin') {
              const area: Box = [x - half, y - half, x + half, y + half];
              if (pins.some(pin => meets(area, pin)) || pinned.some(bar => meets(area, bar)) || texts.some(text => meets([x - 11, y - 11, x + 11, y + 11], text))) continue;
              const crowded = texts.some(text => meets(area, text));
              if (crowded && strict) continue;
              // The line back to the box, when there is one, crosses no text.
              const from = side === 'left' ? [L, y] : side === 'right' ? [R, y] : side === 'top' ? [x, T] : [x, B];
              if (Math.hypot(x - from[0], y - from[1]) > hit) {
                const wire: Box = [Math.min(x, from[0]) - 1.5, Math.min(y, from[1]) - 1.5, Math.max(x, from[0]) + 1.5, Math.max(y, from[1]) + 1.5];
                if (texts.some(text => meets(wire, text))) continue;
              }
              if (crowded) extra += 40;
            }
            // A small box keeps its margin handles within a finger's width of its side.
            const cost = extra + Math.abs(along) * (small ? 3 : 1) + (depth - natural) + (small && kind === 'margin' && depth > Math.max(40, natural) ? 100 : 0);
            if (cost < least) { least = cost; best = [x, y]; }
          }
        }
        return best;
      };
      const own = (kind: Kind, side: Side) => handles.find(item => item.kind === kind && item.side === side)!.node;
      const hold = ([x, y]: [number, number]) => placed.push([x - half, y - half, x + half, y + half]);
      // Four padding handles, each centred on its own side, or the one combined handle when they do not all fit.
      const found: Array<[HTMLElement, [number, number]]> = [];
      for (const side of SIDES) {
        const spot = find('padding', side, at('padding', side) * scale(side), false, true);
        if (!spot) break;
        hold(spot);
        found.push([own('padding', side), spot]);
      }
      const complete = found.length === 4;
      if (complete) found.forEach(([node, spot]) => mark(node, ...spot));
      else placed.length = 0;
      for (const side of SIDES) {
        const value = at('margin', side) * scale(side);
        // A margin handle takes the nearest clear spot, first off all text, then only off the text under its middle; with none it is hidden (the panel still sets it).
        let spot: [number, number] | undefined;
        for (strict of [true, false]) {
          spot = find('margin', side, value, false) ?? find('margin', side, value, true) ?? find('margin', side, 0, true, true) ?? find('margin', side, value, true, false, true);
          if (spot) break;
        }
        if (!spot) continue;
        hold(spot);
        mark(own('margin', side), ...spot);
        // The line runs straight from the edge to the handle.
        join(side, 'margin', lineStart(side, spot), spot);
      }
      // A narrow, taller box is a pill, and a short one or one filled by its text is a line of text: the handle would cover its label, so it gets none (the panel sets the padding).
      if (!complete && w >= 24 && h >= 24 && !(h >= 32 && (w < 60 || h < 56)) && textHeight < h * 0.7) {
        // A box too small for four padding handles gets one that sets all four sides, on the box.
        const all = own('padding', 'top');
        let spot: [number, number] | undefined, least = Infinity;
        const cx = (L + R) / 2, cy = (T + B) / 2;
        // Its whole 44 by 44 target stays off every rendered resize area, spacing handle, comment pin and pinned bar; nothing clear means no handle.
        const rendered = [...root.querySelectorAll<HTMLElement>('.design-geometry__handle')].filter(node => node.getClientRects().length && !node.hidden).map(node => {
          const r = node.getBoundingClientRect();
          return [r.left, r.top, r.right, r.bottom] as Box;
        });
        const spacingHandles = handles.filter(h => h.node !== all && !h.node.hidden && !unplaced.has(h.node)).map(h => {
          const r = h.node.getBoundingClientRect();
          return [r.left, r.top, r.right, r.bottom] as Box;
        });
        const barred: Box[] = [...zones, ...rendered, ...placed, ...spacingHandles, ...pins, ...pinned];
        // On a box tall enough for text, the handle keeps off its middle line, nearer the bottom edge.
        const rows = [0, ...Array.from({ length: Math.floor(h / 22) }, (_, i) => (i + 1) * 11), Math.max(0, h / 2 - 5)];
        for (let dx = 0; dx <= Math.max(0, w / 2); dx += 3) for (const dy of rows) for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
          const x = clampX(cx + sx * dx), y = clampY(cy + sy * dy);
          if (x < L || x > R || y < T || y > B) continue;
          const area: Box = [x - half, y - half, x + half, y + half];
          if (barred.some(other => meets(area, other)) || texts.some(text => meets([x - 11, y - 11, x + 11, y + 11], text))) continue;
          const cost = dx + dy + (h >= 40 && dy < 14 ? 30 : 0) + (h >= 40 && sy < 0 ? 20 : 0);
          if (cost < least) { least = cost; spot = [x, y]; }
        }
        // With no clear spot the handle is left out; the Padding chip and the sheet's padding fields stand in.
        if (spot) {
          all.toggleAttribute('data-all', true);
          fresh.all = all;
          mark(all, ...spot);
        } else noRoom = true;
      }
    } else {
      // Handles sit mid-band, so they stay off the content; a narrow band keeps them half a hit area out.
      const roomy = rect.width >= 3 * hit && rect.height >= 3 * hit;
      for (const { kind, side, node } of handles) {
        if (kind === 'padding' && !roomy) continue;
        const f = frames[kind], value = at(kind, side) * scale(side);
        const offset = Math.max(value / 2, kind === 'padding' ? 12 : half);
        const sign = kind === 'padding' ? 1 : -1;
        const x = side === 'left' ? f.L + sign * offset : side === 'right' ? f.R - sign * offset : (f.L + f.R) / 2;
        const y = side === 'top' ? f.T + sign * offset : side === 'bottom' ? f.B - sign * offset : (f.T + f.B) / 2;
        // On a phone the side margin handles stay on screen, 8px in from its edges.
        const left = kind === 'margin' && side !== 'top' && side !== 'bottom' && narrow ? Math.min(Math.max(x - half, 8), vw - 8 - hit) : x - half;
        put(node, whole(left), whole(y - half), left + half, y);
      }
    }
    if (!replay) laid = fresh;
    if (drag && !replay) frozen = fresh;
    for (const { kind, side, node } of handles) {
      // Mid-drag only the held handle's reading follows; the release names them all again.
      if (drag && drag.source !== node) continue;
      const name = node.hasAttribute('data-all') ? `All ${kind} sides` : `${side[0].toUpperCase()}${side.slice(1)} ${kind}`;
      const now = round(at(kind, side));
      node.setAttribute('aria-label', name);
      const [least, most] = ranges.get(node) ?? rangeOf(kind, now);
      node.setAttribute('aria-valuemin', String(least));
      node.setAttribute('aria-valuenow', String(now));
      node.setAttribute('aria-valuemax', String(most));
      node.setAttribute('aria-valuetext', `${name} ${now}px`);
    }
    // One value at a time, the hovered or dragged handle's, beside it and outside the outline: never on the card's text.
    for (const { kind, side, node } of values) {
      const handle = handles.find(h => h.kind === kind && h.side === side)!.node, spot = spots.get(handle);
      if (!spot || (drag ? drag.source !== handle : hot !== handle)) continue;
      const text = `${round(at(kind, side))}px`, across = side === 'top' || side === 'bottom';
      const w = text.length * 6 + 12, gap = half + 4;
      // Right beside the handle on its outer side; a padding handle sits inside the box, so its value goes just past the outline.
      let x: number, y: number;
      if (across) {
        // Beside the handle (flipping at the viewport edge), level with it, or just above or below the outline for a padding one.
        x = spot[0] + gap + w > vw - 4 ? spot[0] - gap - w : spot[0] + gap;
        y = kind === 'margin' ? spot[1] - 8 : side === 'top' ? T - 20 : B + 4;
      } else {
        // A padding value sits just past the outline, below its handle's level so a margin pill beside it stays clear.
        y = kind === 'margin' ? spot[1] - 8 : spot[1] + gap + 16 > vh - 4 ? spot[1] - gap - 16 : spot[1] + gap;
        x = side === 'left' ? (kind === 'margin' ? spot[0] - gap - w : L - 4 - w) : (kind === 'margin' ? spot[0] + gap : R + 4);
      }
      if (node.textContent !== text) node.textContent = text;
      node.hidden = false;
      node.style.setProperty('--w', `${w}px`);
      const lx = whole(Math.min(Math.max(x, 4), vw - 4 - w)), ly = whole(Math.min(Math.max(y, 4), vh - 20));
      node.style.transform = `translate(${lx}px,${ly}px)`;
    }
    const other = !drag && reference(el);
    if (other) {
      const target = screenRect(other);
      const b = other.contains(el) ? clip(target) : target;
      measure({ left: L, top: T, right: R, bottom: B }, b, sx, sy).slice(0, 6).forEach((segment, i) => {
        const x = Math.min(segment.x1, segment.x2), y = Math.min(segment.y1, segment.y2);
        place(lines[i], x, y, Math.max(1, Math.abs(segment.x2 - segment.x1)), Math.max(1, Math.abs(segment.y2 - segment.y1)));
        tags[i].textContent = segment.text;
        centre(tags[i], (segment.x1 + segment.x2) / 2, (segment.y1 + segment.y2) / 2);
      });
    }
  }
  const request = () => { if (!frame && !settling) frame = requestAnimationFrame(draw); };
  // A key press changes the page at once; everything that reads it back (fields, quick bar, readout) follows in the next frame.
  let later = 0;
  const updateLater = () => { if (!later) later = requestAnimationFrame(() => { later = 0; hooks.update(); }); };
  // Presses on one handle in quick succession are one undo step, until a pause of half a second or the handle loses focus.
  let group: { node: HTMLElement; entry: { undo(): void; redo(): void }; timer: number } | undefined;
  const closeGroup = () => { if (group) clearTimeout(group.timer); group = undefined; };

  // A pointer can move several times per frame; only the latest value is written, at the start of the frame's pass, and at once on release.
  let queued: { delta: number; shift: boolean; alt: boolean } | undefined;
  function flush() {
    const next = queued;
    queued = undefined;
    if (drag && next) setValue(drag, next.delta, next.shift, next.alt);
  }
  function apply(event: PointerEvent, now = false) {
    const current = drag;
    if (!current) return;
    const { side, scale } = current;
    const point = clientPoint(event);
    const horizontal = side === 'left' || side === 'right';
    queued = { delta: (horizontal ? point.x - current.x : point.y - current.y) / scale, shift: event.shiftKey, alt: event.altKey };
    if (now) flush();
    else request();
  }

  /** Moves the dragged edge by `delta` CSS pixels from where the drag began. */
  function setValue(current: Drag, delta: number, shiftKey: boolean, altKey: boolean) {
    const { element, kind, side, start } = current;
    // Dragging the inner edge inward grows padding; dragging the outer edge outward grows margin.
    const direction = (side === 'top' || side === 'left' ? 1 : -1) * (kind === 'padding' ? 1 : -1);
    let value = start[side] + delta * direction;
    if (shiftKey) value = Math.round(value / STEP) * STEP;
    value = Math.max(current.min, Math.round(value));
    const write = new Map<string, string>([[prop(kind, side), `${value}px`]]);
    if (altKey) write.set(prop(kind, OPPOSITE[side]), `${value}px`);
    if (current.all) for (const s of SIDES) write.set(prop(kind, s), `${value}px`);
    // A release where the last move left it writes nothing again.
    if (write.size === current.values.size && [...write].every(([name, v]) => current.values.get(name) === v)) return;
    changePreviewStyles(element, current.before.keys(), () => {
      for (const [name, snapshot] of current.before) {
        const next = write.get(name);
        if (next === undefined) snapshot.restore();
        else element.style.setProperty(name, next, snapshot.priority);
      }
    }, false);
    current.values = write;
    // The held value's reading is known before the page is read, so the pass after the read changes no text.
    const label = values.find(v => v.kind === kind && v.side === side)!.node;
    if (label.textContent !== `${value}px`) label.textContent = `${value}px`;
    hooks.track(element, prop(kind, side));
    surface.dataset.dragging = '';
    // Only the fields being written follow the finger; the full inspector refresh waits for the release.
    hooks.refresh(new Set([...write.keys(), kind]));
    request();
  }

  function finish(cancel = false) {
    const current = drag;
    if (!current) return;
    queued = undefined;
    // A pointer's hold lasts until the release has painted, so the bookkeeping below redraws nothing yet.
    if (current.pointer === -1) current.release?.();
    drag = undefined;
    frozen = undefined;
    obstacles = undefined;
    surface.removeAttribute('data-dragging');
    const { element, before, values: written } = current;
    const keyboard = current.pointer === -1;
    const final = new Map<string, [string, string]>();
    for (const [name, snapshot] of before) {
      const value = written.get(name);
      if (value !== undefined && !cancel && value !== snapshot.value) final.set(name, [value, snapshot.priority]);
    }
    const restore = () => [...before.values()].reverse().forEach(snapshot => snapshot.restore());
    changePreviewStyles(element, before.keys(), restore, false);
    restore();
    if (!cancel && final.size) {
      const bindings: Array<(() => void) | undefined> = [];
      for (const name of final.keys()) hooks.remember(element, name);
      const redo = () => {
        for (const [name, [value, priority]] of final) {
          element.style.setProperty(name, value, priority);
          hooks.tokens()?.syncDesignTokenBinding(element, name);
          hooks.track(element, name);
        }
      };
      for (const [name, [value, priority]] of final) {
        const binding = hooks.tokens()?.noteDesignTokenOverride(element, name, value);
        bindings.push(binding?.undo);
        element.style.setProperty(name, value, binding?.priority ?? priority);
        hooks.track(element, name);
      }
      // One drag is one undo step, however many sides it set; so is a run of key presses on one handle.
      const entry = {
        element,
        // What Undo and Redo announce: the first property this step set.
        spoken: [...final.keys()][0],
        undo() {
          restore();
          bindings.reverse().forEach(undo => undo?.());
          for (const name of before.keys()) { hooks.tokens()?.syncDesignTokenBinding(element, name); hooks.track(element, name); }
        },
        redo,
      };
      const history = hooks.history as Array<unknown>;
      if (keyboard && group && group.node === current.source && history[history.length - 1] === group.entry) {
        const first = group.entry, undoFirst = first.undo.bind(first);
        first.undo = () => { entry.undo(); undoFirst(); };
        first.redo = redo;
      } else {
        history.push(entry);
        closeGroup();
        if (keyboard) group = { node: current.source as HTMLElement, entry, timer: 0 };
      }
      if (keyboard && group) { clearTimeout(group.timer); group.timer = window.setTimeout(closeGroup, 500); }
      surface.dispatchEvent(new CustomEvent('palette-announce', { detail: `${current.source.getAttribute('aria-label') ?? `${current.side} ${current.kind}`} ${[...final.values()][0][0]}`, bubbles: true, composed: true }));
    }
    try { if (current.source.hasPointerCapture(current.pointer)) current.source.releasePointerCapture(current.pointer); } catch { /* Already released. */ }
    current.source.removeAttribute('data-active');
    if (keyboard) { updateLater(); request(); return; }
    cancelAnimationFrame(frame);
    frame = 0;
    // The release's own frame only paints; the full redraw of handles, fields and outlines follows it, before the next.
    // An earlier release still waiting settles now, so its hold never outlives this one.
    if (settling) { cancelAnimationFrame(settling); clearTimeout(settling); settling = 0; unheld?.(); }
    unheld = current.release;
    settling = requestAnimationFrame(() => { settling = window.setTimeout(settle); });
    function settle() {
      settling = 0;
      const release = unheld;
      unheld = undefined;
      release?.();
      hooks.update();
      stale();
      request();
    }
  }

  /** Starts changing a handle's edge, from a pointer at `point` or, with none, from the keyboard. */
  function begin(kind: Kind, side: Side, node: HTMLElement, pointer: number, point: { x: number; y: number }) {
    const element = hooks.selected();
    if (!hooks.enabled() || !element || !isHTMLElement(element)) return;
    {
      finish(true);
      const css = getComputedStyle(element);
      const rect = screenRect(element);
      const horizontal = side === 'left' || side === 'right';
      const scale = (horizontal ? (element.offsetWidth ? rect.width / element.offsetWidth : 1) : (element.offsetHeight ? rect.height / element.offsetHeight : 1)) || 1;
      const all = node.hasAttribute('data-all');
      const names = all ? SIDES.map(s => prop(kind, s)) : [prop(kind, side), prop(kind, OPPOSITE[side])];
      for (const name of names) hooks.remember(element, name);
      drag = {
        element, kind, side, pointer, source: node, all, x: point.x, y: point.y, scale, min: 0,
        start: Object.fromEntries(SIDES.map(s => [s, num(css.getPropertyValue(prop(kind, s)))])) as Record<Side, number>,
        before: new Map(names.map(name => [name, inlineStyleSnapshot(element, name)])), values: new Map(),
      };
      // A negative margin may stay negative; a key press uses the range its handle reported when focus arrived.
      drag.min = pointer === -1 && ranges.has(node) ? ranges.get(node)![0] : kind === 'margin' ? Math.min(0, drag.start[side]) : 0;
      node.setAttribute('data-active', '');
      if (pointer !== -1) drag.release = holdPreviewStyles(element);
      // The handles stay where they were drawn when it was pressed; placing them again is the slowest part of a frame.
      frozen = laid?.element === element ? laid : undefined;
      request();
    }
    return drag;
  }

  for (const { kind, side, node } of handles) {
    const horizontal = side === 'left' || side === 'right';
    rove.add(node, 10 + handles.findIndex(h => h.node === node), (dx, dy) => {
      const current = begin(kind, side, node, -1, { x: 0, y: 0 });
      if (!current) return;
      setValue(current, horizontal ? dx : dy, false, false);
      finish();
    }, {
      axis: horizontal ? 'x' : 'y',
      sign: (side === 'top' || side === 'left' ? 1 : -1) * (kind === 'padding' ? 1 : -1) as 1 | -1,
      cross: () => `${node.getAttribute('aria-label')} moves with ${horizontal ? 'Left and Right' : 'Up and Down'}`,
    }, prop(kind, side));
    node.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !hooks.enabled() || !hooks.selected()) return;
      event.preventDefault(); event.stopPropagation();
      // A finger's touch area reaches past the 44px box; a tap outside it belongs to whatever is under it.
      const box = node.getBoundingClientRect();
      if (event.pointerType !== 'mouse' && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)) { const at = clientPoint(event); hooks.pick(at.x, at.y); return; }
      if (begin(kind, side, node, event.pointerId, clientPoint(event))) node.setPointerCapture(event.pointerId);
    });
    node.addEventListener('focus', () => {
      const element = hooks.selected();
      if (element?.isConnected && isHTMLElement(element)) ranges.set(node, rangeOf(kind, round(num(getComputedStyle(element).getPropertyValue(prop(kind, side))))));
      hot = node; request();
    });
    node.addEventListener('blur', () => { closeGroup(); ranges.delete(node); if (hot === node) { hot = undefined; request(); } });
    node.addEventListener('pointerenter', () => { hot = node; request(); });
    node.addEventListener('pointerleave', () => { if (hot === node) { hot = undefined; request(); } });
    node.addEventListener('pointermove', event => { if (drag?.source === node && event.pointerId === drag.pointer) apply(event); });
    node.addEventListener('pointerup', event => { if (drag?.source === node) { apply(event, true); finish(); } });
    node.addEventListener('pointercancel', () => finish(true));
    node.addEventListener('lostpointercapture', () => finish());
  }

  const listen = (type: string, listener: (event: never) => void, options: AddEventListenerOptions = {}) => {
    const full = { capture: true, passive: true, ...options, signal };
    window.addEventListener(type, listener as EventListener, full);
    onFrame(type, listener, full, 'window');
  };
  listen('scroll', () => { stale(); request(); });
  listen('resize', () => { stale(); request(); });
  // A held handle redraws on each move, so its own style writes ask for no extra pass; a held resize's wait for the release.
  const watch = typeof MutationObserver === 'function' ? new MutationObserver(() => { if (!drag && !settling && !handleHeld()) { stale(); request(); } }) : undefined;
  watch?.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  signal.addEventListener('abort', () => watch?.disconnect(), { once: true });
  listen('pointermove', ((event: PointerEvent) => {
    touch = event.pointerType === 'touch' || coarse();
    pen = event.pointerType === 'pen';
    if (alt !== event.altKey) { alt = event.altKey; request(); }
  }) as never);
  listen('pointerdown', ((event: PointerEvent) => { if (event.pointerType === 'touch' || event.pointerType === 'pen') { touch = event.pointerType === 'touch' || coarse(); pen = event.pointerType === 'pen'; request(); } }) as never);
  const keys = ((event: KeyboardEvent) => {
    if (event.key === 'Escape' && drag) { event.preventDefault(); event.stopImmediatePropagation(); finish(true); return; }
    if (event.key === 'Alt' || alt !== event.altKey) { alt = event.type === 'keydown' ? true : event.altKey && event.key !== 'Alt'; request(); }
  }) as never;
  listen('keydown', keys, { passive: false });
  listen('keyup', keys);
  window.addEventListener('blur', () => { alt = false; request(); }, { signal });
  touch = coarse();
  hooks.signal.addEventListener('abort', () => { drag?.release?.(); unheld?.(); cancelAnimationFrame(frame); cancelAnimationFrame(settling); clearTimeout(settling); cancelAnimationFrame(later); closeGroup(); controller.abort(); surface.remove(); style.remove(); }, { once: true });
  request();
  return { render: request, cancel: () => finish(true) };
}
