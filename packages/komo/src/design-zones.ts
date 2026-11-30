/** A hit area as [left, top, right, bottom]. */
export type Zone = [number, number, number, number];
type Bounds = { left: number; top: number; right: number; bottom: number };

/** A finger's resize and spacing hit areas are this wide. */
export const COARSE = 44;
/** The shortest stretch between two corner zones for which a side zone is drawn; it is still a full finger wide, the corner zones winning where they meet. */
const EDGE_MIN = 20;

/**
 * The resize hit areas on a box for a finger, by handle name (n, ne, e, ...). Each reaches outward so the body stays draggable and at most
 * a quarter of the box inward; a side zone too short between its corner zones is left out, and a zone slides inward rather than run off the screen.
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
  return { zones, inward, tiny };
}
