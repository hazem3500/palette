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
