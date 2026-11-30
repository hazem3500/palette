import { toScreen } from './frame-target.js';

/** A hit area as [left, top, right, bottom]. */
export type Zone = [number, number, number, number];
type Bounds = { left: number; top: number; right: number; bottom: number };

/** A finger's resize and spacing hit areas are this wide. */
export const COARSE = 44;
/** The shortest stretch between two corner zones for which a side zone is drawn; it is still a full finger wide, the corner zones winning where they meet. */
const EDGE_MIN = 20;

/**
 * The resize hit areas on a box for a finger, by handle name (n, ne, e, ...). Each reaches outward so the body stays draggable and at most
 * a quarter of the box inward; a side zone ends where its corner zones begin and is left out when that leaves under 20px, and a zone slides inward rather than run off the screen.
 * The geometry layer draws these, and the spacing layer keeps its own handles clear of them.
 */
export function touchZones(left: number, top: number, right: number, bottom: number, bounds: Bounds) {
  const tiny = right - left < 24 || bottom - top < 24, inward = tiny ? 0 : Math.min(14, Math.min(right - left, bottom - top) >> 2), reach = COARSE - inward;
  const span = (low: number, high: number, side: number): [number, number] | undefined => side < 0 ? [low - reach, low + inward] : side > 0 ? [high - inward, high + reach]
    : high - low - 2 * inward >= COARSE ? [low + inward, high - inward] : tiny || high - low - 2 * inward < EDGE_MIN ? undefined : [(low + high - COARSE) / 2, (low + high + COARSE) / 2];
  const fit = ([low, high]: [number, number], min: number, max: number): [number, number] => high - low > COARSE || max - min < high - low ? [low, high] : low < min ? [min, min + high - low] : high > max ? [max - high + low, max] : [low, high];
  const zones: Record<string, Zone> = {};
  for (const [name, ex, ey] of [['n', 0, -1], ['s', 0, 1], ['e', 1, 0], ['w', -1, 0], ['nw', -1, -1], ['ne', 1, -1], ['sw', -1, 1], ['se', 1, 1]] as const) {
    const x = span(left, right, ex), y = span(top, bottom, ey);
    if (!x || !y) continue;
    const [x0, x1] = fit(x, bounds.left, bounds.right), [y0, y1] = fit(y, bounds.top, bounds.bottom);
    zones[name] = [x0, y0, x1, y1];
  }
  // A side zone ends where the corner zones begin, so no finger lands on two handles.
  const { nw, ne, sw } = zones;
  for (const name of ['n', 's', 'e', 'w']) {
    const zone = zones[name];
    if (!zone) continue;
    if (name === 'n' || name === 's') { if (nw) zone[0] = Math.max(zone[0], nw[2]); if (ne) zone[2] = Math.min(zone[2], ne[0]); if (zone[2] - zone[0] < EDGE_MIN) delete zones[name]; }
    else { if (nw) zone[1] = Math.max(zone[1], nw[3]); if (sw) zone[3] = Math.min(zone[3], sw[1]); if (zone[3] - zone[1] < EDGE_MIN) delete zones[name]; }
  }
  return { zones, inward, tiny };
}

/** Fixed and sticky bars (a pinned header, a bottom bar) that a handle must not sit on, unless they hold the selection. */
export function readPinned(el: Element, host: Element, vw: number, vh: number) {
  const doc = el.ownerDocument, view = doc.defaultView, found: Zone[] = [];
  if (!doc.body || !view) return found;
  let seen = 0;
  for (const node of doc.body.querySelectorAll('*')) {
    if (++seen > 2500) break;
    if (host.contains(node) || node.contains(el) || el.contains(node)) continue;
    const position = view.getComputedStyle(node).position;
    if (position !== 'fixed' && position !== 'sticky') continue;
    const box = toScreen(node.getBoundingClientRect(), view);
    if (box.right - box.left < 1 || box.bottom - box.top < 1 || box.right < 0 || box.bottom < 0 || box.left > vw || box.top > vh) continue;
    if ((box.right - box.left) * (box.bottom - box.top) > vw * vh * 0.6) continue;
    found.push([box.left, box.top, box.right, box.bottom]);
  }
  return found;
}

/** A hit area with the part under a bar cut away; undefined when the bar covers its middle or leaves too little to grab. */
export function clearOf(zone: Zone, bars: Zone[]): Zone | undefined {
  let [x0, y0, x1, y1] = zone;
  for (const bar of bars) {
    if (!(x0 < bar[2] && bar[0] < x1 && y0 < bar[3] && bar[1] < y1)) continue;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    if (cx > bar[0] && cx < bar[2] && cy > bar[1] && cy < bar[3]) return;
    const cuts: Array<[number, () => void]> = [];
    if (bar[1] > cy) cuts.push([(y1 - bar[1]) * (x1 - x0), () => { y1 = bar[1]; }]);
    if (bar[3] < cy) cuts.push([(bar[3] - y0) * (x1 - x0), () => { y0 = bar[3]; }]);
    if (bar[0] > cx) cuts.push([(x1 - bar[0]) * (y1 - y0), () => { x1 = bar[0]; }]);
    if (bar[2] < cx) cuts.push([(bar[2] - x0) * (y1 - y0), () => { x0 = bar[2]; }]);
    if (!cuts.length) return;
    cuts.sort((a, b) => a[0] - b[0])[0][1]();
    if (x1 - x0 < 12 || y1 - y0 < 12) return;
  }
  return [x0, y0, x1, y1];
}

const meets = (a: Zone, b: Zone) => a[0] < b[2] - 0.5 && b[0] < a[2] - 0.5 && a[1] < b[3] - 0.5 && b[1] < a[3] - 0.5;

/** The visible comment pins in screen pixels, each grown by `gap`, so a handle can keep clear of them. */
export function readPins(root: ParentNode, gap = 0): Zone[] {
  return [...root.querySelectorAll<HTMLElement>('.pins > :is(.pin, .pin-stack)')].filter(pin => pin.getClientRects().length).map(pin => {
    const box = pin.getBoundingClientRect();
    return [box.left - gap, box.top - gap, box.right + gap, box.bottom + gap] as Zone;
  });
}

/**
 * A finger's hit area moved or cut clear of every obstacle (pinned bars, comment pins) while it stays a full
 * 44 by 44 and still holds its dot, or undefined when no such place exists; the inspector's size fields stay the alternative.
 */
function clearTouch(zone: Zone, obstacles: Zone[], dot: [number, number], bounds: Bounds, depth = 4): Zone | undefined {
  const hit = obstacles.find(bar => meets(zone, bar));
  if (!hit) return zone;
  if (!depth) return;
  const [x0, y0, x1, y1] = zone, w = x1 - x0, h = y1 - y0;
  const options: Zone[] = [
    [x0, y0, hit[0], y1], [hit[2], y0, x1, y1], [x0, y0, x1, hit[1]], [x0, hit[3], x1, y1],
    [hit[0] - w, y0, hit[0], y1], [hit[2], y0, hit[2] + w, y1], [x0, hit[1] - h, x1, hit[1]], [x0, hit[3], x1, hit[3] + h],
  ];
  let best: Zone | undefined, least = Infinity;
  for (const next of options) {
    if (next[2] - next[0] < COARSE - 0.01 || next[3] - next[1] < COARSE - 0.01) continue;
    if (next[0] < bounds.left - 0.01 || next[1] < bounds.top - 0.01 || next[2] > bounds.right + 0.01 || next[3] > bounds.bottom + 0.01) continue;
    if (dot[0] < next[0] - 0.5 || dot[0] > next[2] + 0.5 || dot[1] < next[1] - 0.5 || dot[1] > next[3] + 0.5) continue;
    const solved = clearTouch(next, obstacles, dot, bounds, depth - 1);
    if (!solved) continue;
    const cost = Math.abs((solved[0] + solved[2] - x0 - x1) / 2) + Math.abs((solved[1] + solved[3] - y0 - y1) / 2) - (solved[2] - solved[0]) * (solved[3] - solved[1]) / 1000;
    if (cost < least) { least = cost; best = solved; }
  }
  return best;
}

/**
 * Settles a finger's resize areas against bars and pins: corners first, then each side zone, cut where a moved corner now meets it.
 * A zone that meets an obstacle is moved or cut clear and stays 44 by 44, or is dropped; `dots` are where each handle's square sits.
 */
export function clearTouchZones(zones: Record<string, Zone>, dots: Record<string, [number, number]>, obstacles: Zone[], bounds: Bounds) {
  const out: Record<string, Zone> = {};
  // Beside a bar or pin, every area keeps a finger's width or goes; clear of them a short button keeps its short side zones.
  const crowded = Object.values(zones).some(zone => obstacles.some(bar => meets(zone, bar)));
  for (const name of ['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w']) {
    let zone: Zone | undefined = zones[name];
    if (!zone) continue;
    const corners = Object.values(out);
    if (name.length === 1) {
      // A side zone ends where a corner zone, moved or not, begins.
      const across = name === 'n' || name === 's';
      for (const other of corners) {
        if (!meets(zone, other)) continue;
        const [low, high] = across ? [0, 2] : [1, 3];
        if ((other[low] + other[high]) / 2 < (zone[low] + zone[high]) / 2) zone = (across ? [other[2], zone[1], zone[2], zone[3]] : [zone[0], other[3], zone[2], zone[3]]) as Zone;
        else zone = (across ? [zone[0], zone[1], other[0], zone[3]] : [zone[0], zone[1], zone[2], other[1]]) as Zone;
      }
      if ((across ? zone[2] - zone[0] : zone[3] - zone[1]) < EDGE_MIN) continue;
    }
    const blocked = obstacles.some(bar => meets(zone!, bar));
    if (blocked) zone = clearTouch(zone, [...obstacles, ...(name.length === 1 ? corners : [])], dots[name], bounds);
    // A target under a finger's width is dropped; the inspector size fields stay as the alternative.
    if (!zone || (crowded && (zone[2] - zone[0] < COARSE - 0.01 || zone[3] - zone[1] < COARSE - 0.01))) continue;
    out[name] = zone;
  }
  return out;
}
