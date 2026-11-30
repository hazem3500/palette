import { handleKeys } from './design-handle-keys.js';
import { clientPoint, isHTMLElement, onFrame, screenRect } from './frame-target.js';
import { changePreviewStyles, inlineStyleSnapshot } from './design-preview.js';
import type { DesignTarget } from './design-target.js';
import { touchZones } from './design-zones.js';

type Hooks = {
  signal: AbortSignal;
  options: { root: ShadowRoot | HTMLElement; host: HTMLElement };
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

const styles = `.design-spacing{--sp-pad:#5fae5f;--sp-mar:#e8913a;--sp-red:#f24822;--sp-ink:#fff;position:fixed;inset:0;pointer-events:none;z-index:2;contain:layout style}
:host(.light) .design-spacing{--sp-pad:#2e8b3a;--sp-mar:#c2650d}
.design-spacing[hidden],.design-spacing [hidden]{display:none}
:host(.design-active[data-palette-overlays-hidden]) .design-spacing{visibility:hidden}
.design-spacing>*{position:fixed;left:0;top:0;box-sizing:border-box;transform-origin:0 0;will-change:transform}
.design-spacing__band{width:1px;height:1px}
.design-spacing__band[data-kind=padding]{background:color-mix(in oklab,var(--sp-pad) 34%,transparent)}
.design-spacing__band[data-kind=margin]{background:color-mix(in oklab,var(--sp-mar) 30%,transparent)}
.design-spacing__link{width:1px;height:1px;background:var(--sp-mar);opacity:.7}.design-spacing__link[data-kind=padding]{background:var(--sp-pad)}
.design-spacing__line{width:1px;height:1px;background:var(--sp-red)}
.design-spacing__label{box-sizing:border-box;min-width:var(--w,0);text-align:center;padding:1px 5px;border-radius:4px;font:600 10px/14px system-ui,sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap;background:#1c1c1ce6;color:#fff;box-shadow:0 0 0 1px #ffffff40}
:host(.light) .design-spacing__label{background:#fffffff2;color:#1c1c1c;box-shadow:0 0 0 1px #00000026}
.design-spacing__label[data-kind=padding]{color:#b8e6b8}.design-spacing__label[data-kind=margin]{color:#ffd0a0}
:host(.light) .design-spacing__label[data-kind=padding]{color:#1f6a29}:host(.light) .design-spacing__label[data-kind=margin]{color:#8f4a06}
.design-spacing__label[data-kind=measure]{background:var(--sp-red);color:var(--sp-ink);box-shadow:none}
.design-spacing__handle{pointer-events:auto;touch-action:none;width:var(--hit);height:var(--hit)}
.design-spacing__handle::after{content:'';position:absolute;left:50%;top:50%;translate:-50% -50%;border-radius:3px;background:var(--hue);box-shadow:0 0 0 1.5px #fff,0 1px 3px #0004}
.design-spacing__handle[data-side=top]::after,.design-spacing__handle[data-side=bottom]::after{width:18px;height:5px}
.design-spacing__handle[data-side=left]::after,.design-spacing__handle[data-side=right]::after{width:5px;height:18px}
.design-spacing:not([data-touch]) .design-spacing__handle[data-kind=margin]:is([data-side=top],[data-side=bottom]){height:8px}.design-spacing:not([data-touch]) .design-spacing__handle[data-kind=margin]:is([data-side=left],[data-side=right]){width:8px}
.design-spacing:not([data-touch]) .design-spacing__handle[data-kind=margin][data-side=bottom]{margin-top:8px}.design-spacing:not([data-touch]) .design-spacing__handle[data-kind=margin][data-side=right]{margin-left:8px}
.design-spacing:not([data-touch]) .design-spacing__handle[data-kind=margin][data-side=top]::after{top:100%}.design-spacing:not([data-touch]) .design-spacing__handle[data-kind=margin][data-side=left]::after{left:100%}
.design-spacing:not([data-touch]) .design-spacing__handle[data-kind=margin][data-side=bottom]::after{top:0}.design-spacing:not([data-touch]) .design-spacing__handle[data-kind=margin][data-side=right]::after{left:0}
.design-spacing__handle[data-kind=padding]{--hue:var(--sp-pad)}.design-spacing__handle[data-kind=margin]{--hue:var(--sp-mar)}
.design-spacing__handle[data-side=top],.design-spacing__handle[data-side=bottom]{cursor:ns-resize}
.design-spacing__handle[data-side=left],.design-spacing__handle[data-side=right]{cursor:ew-resize}
.design-spacing__handle[data-all]::after{width:14px;height:14px}
.design-spacing__handle:focus-visible{outline:none}.design-spacing__handle:focus-visible::after,.design-spacing__handle[data-fine]::after{box-shadow:0 0 0 2px #fff,0 0 0 4px var(--hue)}.design-spacing__handle[data-active]::after{box-shadow:0 0 0 2px #fff,0 0 0 4px var(--hue)}
.design-spacing[data-dragging] .design-spacing__line,.design-spacing[data-dragging] .design-spacing__label[data-kind=measure]{display:none}
.design-spacing[data-dragging] .design-spacing__handle:not([data-active]){opacity:.35}`;

type Drag = {
  element: DesignTarget; kind: Kind; side: Side; pointer: number; source: Element; all: boolean;
  x: number; y: number; start: Record<Side, number>; scale: number;
  before: Map<string, ReturnType<typeof inlineStyleSnapshot>>;
  values: Map<string, string>;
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
  root.append(style, surface);
  const rove = handleKeys(hooks);

  const coarse = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  // A finger or a pen never hovers, so neither draws distance guides to the element under it.
  let touch = false, pen = false, alt = false;
  let drag: Drag | undefined;
  // The handle under the pointer; only its value, or the dragged one's, shows.
  let hot: HTMLElement | undefined;
  let frame = 0;
  const controller = new AbortController();
  const signal = AbortSignal.any ? AbortSignal.any([controller.signal, hooks.signal]) : controller.signal;

  let unplaced = new Set<HTMLElement>();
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
  const clip = (rect: DOMRect): Rect => ({
    left: Math.max(rect.left, 0), top: Math.max(rect.top, 0),
    right: Math.min(rect.right, document.documentElement.clientWidth || innerWidth),
    bottom: Math.min(rect.bottom, document.documentElement.clientHeight || innerHeight),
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

  /** One batched read-then-write pass; every overlay moves by transform only. */
  function draw() {
    frame = 0;
    // A handle stays shown through the pass unless it goes unplaced, so layout never sees a focused one hidden and drops its focus.
    unplaced = new Set(handles.map(h => h.node));
    reset();
    try { paint(); } finally {
      for (const node of unplaced) node.hidden = true;
      rove.sync();
    }
  }

  function paint() {
    const element = hooks.selected();
    const visible = hooks.enabled() && !hooks.before() && !!element?.isConnected && isHTMLElement(element);
    surface.hidden = !visible;
    surface.toggleAttribute('data-touch', touch);
    if (!visible) { if (drag) finish(true); return; }
    const el = element as HTMLElement;
    const rect = screenRect(el);
    if (!rect.width || !rect.height || getComputedStyle(el).display === 'none') return;
    const css = getComputedStyle(el);
    const sx = el.offsetWidth ? rect.width / el.offsetWidth : 1, sy = el.offsetHeight ? rect.height / el.offsetHeight : 1;
    const pad = sides(css, 'padding'), mar = sides(css, 'margin'), border = sides(css, 'border', '-width');
    const dpr = devicePixelRatio || 1, whole = (value: number) => Math.round(value * dpr) / dpr;
    const L = whole(rect.left), T = whole(rect.top), R = whole(rect.right), B = whole(rect.bottom);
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
    const vw = document.documentElement.clientWidth || innerWidth, vh = document.documentElement.clientHeight || innerHeight;
    const spots = new Map<HTMLElement, [number, number]>();
    // A handle pushed off its edge keeps a short line back to it.
    const join = (side: Side, kind: Kind, from: [number, number], to: [number, number]) => {
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
      if (length <= hit) return;
      const link = links[`${kind}-${side}`];
      link.hidden = false;
      link.style.transform = `translate(${from[0]}px,${from[1]}px) rotate(${Math.atan2(to[1] - from[1], to[0] - from[0])}rad) scale(${length},1)`;
    };
    const mark = (node: HTMLElement, x: number, y: number) => { place(node, whole(x - half), whole(y - half)); spots.set(node, [x, y]); };
    for (const { node } of handles) { node.style.setProperty('--hit', `${hit}px`); node.toggleAttribute('data-all', false); }
    if (touch) {
      // A finger's 44px areas sit as near their own side as they can: clear of each other and of the resize zones when there is room,
      // and over a small box's zones (never another handle's centre) when there is not.
      type Box = [number, number, number, number];
      const w = R - L, h = B - T, small = Math.min(w, h) < 60;
      // Where the geometry layer draws its resize areas and their dots, as it does.
      const { zones: drawn } = touchZones(L, T, R, B, { left: 0, top: 0, right: vw, bottom: vh });
      const zones: Box[] = Object.values(drawn), placed: Box[] = [];
      const dots: [number, number][] = Object.keys(drawn).map(name => {
        const x = name.includes('w') ? L : name.includes('e') ? R : (L + R) / 2, y = name.includes('n') ? T : name.includes('s') ? B : (T + B) / 2;
        return [x, y] as [number, number];
      });
      const meets = (a: Box, b: Box) => a[0] < b[2] - 0.5 && b[0] < a[2] - 0.5 && a[1] < b[3] - 0.5 && b[1] < a[3] - 0.5;
      const inside = (x: number, y: number, b: Box) => x > b[0] && x < b[2] && y > b[1] && y < b[3];
      const clampX = (x: number) => Math.min(Math.max(x, 4 + half), vw - 4 - half), clampY = (y: number) => Math.min(Math.max(y, 4 + half), vh - 4 - half);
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
        // A margin handle may sit inside the box when its own side has no free outside spot, as on a card as wide as the screen.
        for (const within of kind === 'margin' && !centred ? [false, true] : [false]) {
          const sign = (side === 'left' || side === 'top' ? -1 : 1) * (kind === 'padding' || within ? -1 : 1);
          const natural = within ? half : Math.max(value / 2, half);
          for (let along = centred ? 0 : -176; along <= (centred ? 0 : 176); along += 11) {
            // A small box keeps each margin handle level with its side, however clear a spot further along may be.
            if (small && kind === 'margin' && Math.abs(along) > 24) continue;
            for (let depth = natural; depth <= natural + 110; depth += 4) {
              const x = clampX(across ? mid + along : edge + sign * depth), y = clampY(across ? edge + sign * depth : mid + along);
              if ((kind === 'padding' || within) && (x < L || x > R || y < T || y > B)) continue;
              const extra = price(x, y, loose, bleed);
              if (extra === undefined) continue;
              // A small box keeps its margin handles within a finger's width of its side.
              const cost = extra + (within ? 60 : 0) + Math.abs(along) * (small ? 3 : 1) + (depth - natural) + (small && kind === 'margin' && depth > Math.max(40, natural) ? 100 : 0);
              if (cost < least) { least = cost; best = [x, y]; }
            }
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
        // A margin handle is never dropped: it takes the nearest spot, then the nearest over other areas, then its natural one.
        const spot = find('margin', side, value, false) ?? find('margin', side, value, true) ?? find('margin', side, 0, true, true) ?? find('margin', side, value, true, false, true) ?? [
          clampX(side === 'left' ? L - half : side === 'right' ? R + half : (L + R) / 2), clampY(side === 'top' ? T - half : side === 'bottom' ? B + half : (T + B) / 2)];
        hold(spot);
        mark(own('margin', side), ...spot);
        const mid: [number, number] = side === 'left' ? [L, (T + B) / 2] : side === 'right' ? [R, (T + B) / 2] : side === 'top' ? [(L + R) / 2, T] : [(L + R) / 2, B];
        join(side, 'margin', mid, spot);
      }
      // A narrow, taller box is a pill, and a short one is a line of text: the handle would cover its label, so it gets none (the panel sets the padding).
      if (!complete && w >= 24 && h >= 24 && !(h >= 32 && (w < 60 || h < 56))) {
        // A box too small for four padding handles gets one that sets all four sides, on the box.
        const all = own('padding', 'top');
        let spot: [number, number] | undefined, least = Infinity;
        const cx = (L + R) / 2, cy = (T + B) / 2;
        // On a box tall enough for text, the handle keeps off its middle line, nearer the bottom edge; a box too small to clear every dot lets it come as near as the dot's own size, then cover one.
        const rows = [0, ...Array.from({ length: Math.floor(h / 22) }, (_, i) => (i + 1) * 11), Math.max(0, h / 2 - 5)];
        for (const halo of [HALO, 5, -30]) {
          for (let dx = 0; dx <= Math.max(0, w / 2); dx += 3) for (const dy of rows) for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
            const x = clampX(cx + sx * dx), y = clampY(cy + sy * dy), extra = price(x, y, true, undefined, halo);
            const cost = (extra ?? 0) + dx + dy + (h >= 40 && dy < 14 ? 30 : 0) + (h >= 40 && sy < 0 ? 20 : 0);
            if (extra !== undefined && cost < least) { least = cost; spot = [x, y]; }
          }
          if (spot) break;
        }
        spot ??= [clampX(cx), clampY(cy)];
        all.toggleAttribute('data-all', true);
        mark(all, ...spot);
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
        const left = kind === 'margin' && side !== 'top' && side !== 'bottom' && innerWidth <= 520 ? Math.min(Math.max(x - half, 8), vw - 8 - hit) : x - half;
        place(node, whole(left), whole(y - half));
        spots.set(node, [left + half, y]);
      }
    }
    for (const { kind, side, node } of handles) {
      const name = node.hasAttribute('data-all') ? `All ${kind} sides` : `${side[0].toUpperCase()}${side.slice(1)} ${kind}`;
      node.setAttribute('aria-label', `${name}, ${round(at(kind, side))} pixels`);
    }
    // One value at a time, the hovered or dragged handle's, beside it and outside the outline: never on the card's text.
    for (const { kind, side, node } of values) {
      const handle = handles.find(h => h.kind === kind && h.side === side)!.node, spot = spots.get(handle);
      if (!spot || (drag ? drag.source !== handle : hot !== handle)) continue;
      const text = node.textContent = String(round(at(kind, side))), across = side === 'top' || side === 'bottom';
      const w = text.length * 6 + 12, gap = 14;
      let x: number, y: number;
      if (across) {
        // Right of the pill, flipping left at the viewport edge; padding values sit just past the border.
        x = spot[0] + gap + w > vw - 4 ? spot[0] - gap - w : spot[0] + gap;
        y = kind === 'margin' ? spot[1] - 8 : side === 'top' ? T - 20 : B + 4;
      } else {
        // Below the pill, flipping above at the viewport edge; padding values sit just past the border.
        y = spot[1] + gap + 16 > vh - 4 ? spot[1] - gap - 16 : spot[1] + gap;
        x = side === 'left' ? Math.min(kind === 'margin' ? spot[0] + w / 2 : L, L - 4) - w : Math.max(kind === 'margin' ? spot[0] - w / 2 : R, R + 4);
      }
      node.hidden = false;
      node.style.setProperty('--w', `${w}px`);
      node.style.transform = `translate(${whole(Math.min(Math.max(x, 4), vw - 4 - w))}px,${whole(Math.min(Math.max(y, 4), vh - 20))}px)`;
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
    if (drag) hooks.update();
  }
  const request = () => { if (!frame) frame = requestAnimationFrame(draw); };

  function apply(event: PointerEvent) {
    const current = drag;
    if (!current) return;
    const { side, scale } = current;
    const point = clientPoint(event);
    const horizontal = side === 'left' || side === 'right';
    setValue(current, (horizontal ? point.x - current.x : point.y - current.y) / scale, event.shiftKey, event.altKey);
  }

  /** Moves the dragged edge by `delta` CSS pixels from where the drag began. */
  function setValue(current: Drag, delta: number, shiftKey: boolean, altKey: boolean) {
    const { element, kind, side, start } = current;
    // Dragging the inner edge inward grows padding; dragging the outer edge outward grows margin.
    const direction = (side === 'top' || side === 'left' ? 1 : -1) * (kind === 'padding' ? 1 : -1);
    let value = start[side] + delta * direction;
    if (shiftKey) value = Math.round(value / STEP) * STEP;
    value = Math.max(0, Math.round(value));
    const write = new Map<string, string>([[prop(kind, side), `${value}px`]]);
    if (altKey) write.set(prop(kind, OPPOSITE[side]), `${value}px`);
    if (current.all) for (const s of SIDES) write.set(prop(kind, s), `${value}px`);
    changePreviewStyles(element, current.before.keys(), () => {
      for (const [name, snapshot] of current.before) {
        const next = write.get(name);
        if (next === undefined) snapshot.restore();
        else element.style.setProperty(name, next, snapshot.priority);
      }
    }, false);
    current.values = write;
    hooks.track(element, prop(kind, side));
    surface.dataset.dragging = '';
    request();
  }

  function finish(cancel = false) {
    const current = drag;
    if (!current) return;
    drag = undefined;
    surface.removeAttribute('data-dragging');
    const { element, before, values: written } = current;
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
      // One drag is one undo step, however many sides it set.
      hooks.history.push({
        element,
        undo() {
          restore();
          bindings.reverse().forEach(undo => undo?.());
          for (const name of before.keys()) { hooks.tokens()?.syncDesignTokenBinding(element, name); hooks.track(element, name); }
        },
        redo,
      });
      surface.dispatchEvent(new CustomEvent('palette-announce', { detail: `${current.kind} ${current.side} ${[...final.values()][0][0]}`, bubbles: true, composed: true }));
    }
    try { if (current.source.hasPointerCapture(current.pointer)) current.source.releasePointerCapture(current.pointer); } catch { /* Already released. */ }
    current.source.removeAttribute('data-active');
    hooks.update();
    request();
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
        element, kind, side, pointer, source: node, all, x: point.x, y: point.y, scale,
        start: Object.fromEntries(SIDES.map(s => [s, num(css.getPropertyValue(prop(kind, s)))])) as Record<Side, number>,
        before: new Map(names.map(name => [name, inlineStyleSnapshot(element, name)])), values: new Map(),
      };
      node.setAttribute('data-active', '');
      request();
    }
    return drag;
  }

  for (const { kind, side, node } of handles) {
    rove.add(node, 10 + handles.findIndex(h => h.node === node), (dx, dy) => {
      const current = begin(kind, side, node, -1, { x: 0, y: 0 });
      if (!current) return;
      const horizontal = side === 'left' || side === 'right';
      setValue(current, horizontal ? dx : dy, false, false);
      finish();
    });
    node.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !hooks.enabled() || !hooks.selected()) return;
      event.preventDefault(); event.stopPropagation();
      if (begin(kind, side, node, event.pointerId, clientPoint(event))) node.setPointerCapture(event.pointerId);
    });
    node.addEventListener('focus', () => { hot = node; request(); });
    node.addEventListener('blur', () => { if (hot === node) { hot = undefined; request(); } });
    node.addEventListener('pointerenter', () => { hot = node; request(); });
    node.addEventListener('pointerleave', () => { if (hot === node) { hot = undefined; request(); } });
    node.addEventListener('pointermove', event => { if (drag?.source === node && event.pointerId === drag.pointer) apply(event); });
    node.addEventListener('pointerup', event => { if (drag?.source === node) { apply(event); finish(); } });
    node.addEventListener('pointercancel', () => finish(true));
    node.addEventListener('lostpointercapture', () => finish());
  }

  const listen = (type: string, listener: (event: never) => void, options: AddEventListenerOptions = {}) => {
    const full = { capture: true, passive: true, ...options, signal };
    window.addEventListener(type, listener as EventListener, full);
    onFrame(type, listener, full, 'window');
  };
  listen('scroll', request);
  listen('resize', request);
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
  hooks.signal.addEventListener('abort', () => { cancelAnimationFrame(frame); controller.abort(); surface.remove(); style.remove(); }, { once: true });
  request();
  return { render: request, cancel: () => finish(true) };
}
