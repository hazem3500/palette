import { onFrame } from './frame-target.js';

/** Moves a handle by this many screen pixels, as a drag of it would. */
type Adjust = (dx: number, dy: number) => void;
/** How a handle reads as a slider: the axis its edge moves on, and what a cross-direction arrow says. */
/** `sign` is +1 when arrows toward the positive axis raise the value, -1 when they lower it. */
type Slider = { axis: 'x' | 'y'; cross(): string; sign: 1 | -1; /** The handle writes its own value back after each change. */ live?: boolean };
type Hooks = { signal: AbortSignal; options: { root: ShadowRoot | HTMLElement } };

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const registries = new WeakMap<object, ReturnType<typeof create>>();

/**
 * One tab stop for every resize and spacing handle on the canvas, shared by the layers that draw them.
 * Tab and Shift+Tab walk the handles and leave them past either end, arrows change the focused handle
 * by 1 (Shift by 10), Page Up and Down by 10, Home and End jump to the smallest and largest value, and Escape returns focus to the selection.
 */
export function handleKeys(hooks: Hooks) {
  const root = hooks.options.root;
  let registry = registries.get(root);
  if (!registry) registries.set(root, registry = create(hooks));
  return registry;
}

function create(hooks: Hooks) {
  const items = new Map<HTMLElement, { adjust: Adjust; order: number; slider?: Slider; field?: string }>();
  let current: HTMLElement | undefined, home: HTMLElement | undefined;
  // The handle focus belongs on: set when one takes focus, dropped when focus goes anywhere on purpose.
  let held: HTMLElement | undefined, waiting = 0;
  const shown = () => [...items.keys()].filter(node => node.getClientRects().length).sort((a, b) => items.get(a)!.order - items.get(b)!.order);
  const roving = (node?: HTMLElement) => {
    for (const other of items.keys()) other.tabIndex = other === node ? 0 : -1;
  };
  /** Keeps exactly one visible handle in the tab order: the last one used, else the first. */
  const sync = () => {
    const list = shown();
    current = current && list.includes(current) ? current : list[0];
    roving(current);
    // An undo or redraw can drop focus from the handle being adjusted; give it back, or to its field.
    const root = hooks.options.root, active = root instanceof ShadowRoot ? root.activeElement : document.activeElement;
    if (held && !held.isConnected) held = undefined;
    if (!held || (active && active !== document.body)) return;
    if (list.includes(held)) { held.focus({ preventScroll: true }); return; }
    // A handle can be missing for a pass or two while the page settles; only one still gone then hands focus to its field.
    const gone = held;
    clearTimeout(waiting);
    waiting = window.setTimeout(() => {
      const root = hooks.options.root, now = root instanceof ShadowRoot ? root.activeElement : document.activeElement;
      if (held !== gone || (now && now !== document.body)) return;
      if (shown().includes(gone)) { gone.focus({ preventScroll: true }); return; }
      const field = items.get(gone)?.field;
      const target = field ? [...root.querySelectorAll<HTMLElement>(`[data-field-property="${CSS.escape(field)}"]`)].find(node => !node.closest('.design-quickbar')) : undefined;
      const control = target?.matches('input,select,button,textarea') ? target : target?.querySelector<HTMLElement>('input,select,button,textarea');
      if (control) { held = undefined; control.focus({ preventScroll: true }); }
    }, 150);
  };
  const say = (node: HTMLElement, text: string) => node.dispatchEvent(new CustomEvent('palette-announce', { detail: text, bubbles: true, composed: true }));
  const keydown = (event: KeyboardEvent) => {
    const node = event.composedPath()[0] as HTMLElement;
    const item = items.get(node);
    if (!item || event.altKey || event.ctrlKey || event.metaKey) return;
    const arrow = ARROWS[event.key];
    const stop = () => { event.preventDefault(); event.stopImmediatePropagation(); };
    if (!item.slider && (event.key === 'Enter' || event.key === ' ')) {
      // A corner has no press action; Enter and Space say which keys resize it, in the live region.
      stop();
      say(node, `${node.getAttribute('aria-label')}: use the arrow keys, Shift for 10 pixels`);
    } else if (event.key === 'Escape') {
      stop();
      held = undefined;
      home?.focus({ preventScroll: true });
    } else if (event.key === 'Tab') {
      // Tab walks the handles; past the last (or before the first) it leaves them as usual.
      const list = shown(), next = list[list.indexOf(node) + (event.shiftKey ? -1 : 1)];
      if (!next) return;
      stop();
      current = held = next;
      roving(next);
      next.focus({ preventScroll: true });
    } else if (item.slider && ['Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) {
      stop();
      const read = (name: string, fallback: number) => parseFloat(node.getAttribute(name) ?? '') || fallback;
      const now = read('aria-valuenow', 0), min = read('aria-valuemin', 0), max = read('aria-valuemax', now);
      const target = Math.min(max, Math.max(min, event.key === 'Home' ? min : event.key === 'End' ? max : now + (event.key === 'PageUp' ? 10 : -10)));
      const delta = (target - now) * item.slider.sign;
      if (delta) {
        item.adjust(item.slider.axis === 'x' ? delta : 0, item.slider.axis === 'y' ? delta : 0);
        // The next key reads this before the redraw lands; a handle that redraws at once reports what was applied.
        if (!item.slider.live) node.setAttribute('aria-valuenow', String(target));
      }
    } else if (arrow) {
      stop();
      const step = event.shiftKey ? 10 : 1;
      // An arrow across a slider's axis says which way the edge moves instead of staying silent.
      if (item.slider && (item.slider.axis === 'x') !== (arrow[0] !== 0)) say(node, item.slider.cross());
      else if (item.slider) {
        // Arrows stay inside the range the handle declares, as Home and End do.
        const read = (name: string, fallback: number) => parseFloat(node.getAttribute(name) ?? '') || fallback;
        const now = read('aria-valuenow', 0), min = read('aria-valuemin', 0), max = read('aria-valuemax', now);
        const move = (item.slider.axis === 'x' ? arrow[0] : arrow[1]) * step * item.slider.sign;
        const target = Math.min(max, Math.max(min, now + move));
        const delta = (target - now) * item.slider.sign;
        if (delta) {
          item.adjust(item.slider.axis === 'x' ? delta : 0, item.slider.axis === 'y' ? delta : 0);
          if (!item.slider.live) node.setAttribute('aria-valuenow', String(target));
        }
      } else item.adjust(arrow[0] * step, arrow[1] * step);
    }
  };
  // Before Design mode's own arrow and Escape handling, which would move the selection or end it.
  window.addEventListener('keydown', keydown, { capture: true, signal: hooks.signal });
  onFrame('keydown', keydown, { capture: true, signal: hooks.signal }, 'window');
  hooks.options.root.addEventListener('focusin', event => {
    const node = event.target as HTMLElement;
    if (items.has(node)) { current = held = node; roving(node); } else held = undefined;
  }, { signal: hooks.signal });
  // Focus that lands outside the handles, on the page or beyond, is no loss to repair.
  window.addEventListener('focusin', event => { if (!event.composedPath().some(node => items.has(node as HTMLElement))) held = undefined; }, { signal: hooks.signal });
  // Choosing something else with the pointer lets go of the handle for good.
  window.addEventListener('pointerdown', () => { held = undefined; }, { capture: true, signal: hooks.signal });
  return {
    /** Registers a handle; `order` places it among the others. */
    add(node: HTMLElement, order: number, adjust: Adjust, slider?: Slider, field?: string) {
      node.tabIndex = -1;
      if (slider) {
        node.setAttribute('role', 'slider');
        node.setAttribute('aria-orientation', slider.axis === 'x' ? 'horizontal' : 'vertical');
        node.setAttribute('aria-description', `${slider.axis === 'x' ? 'Left and Right' : 'Up and Down'} change it by 1 pixel, Shift by 10, Page Up and Page Down by 10, Home and End to the smallest and largest. Tab moves to the next handle, Escape returns to the element.`);
      } else {
        node.setAttribute('role', 'button');
        node.setAttribute('aria-description', 'Left, Right, Up and Down resize it by 1 pixel, Shift by 10. Enter or Space repeats this. Tab moves to the next handle, Escape returns to the element.');
      }
      items.set(node, { adjust, order, slider, field });
    },
    sync,
    /** Where Escape sends focus once no handle is adjusting. */
    home(node: HTMLElement) { home = node; },
  };
}
