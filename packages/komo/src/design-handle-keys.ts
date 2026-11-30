import { onFrame } from './frame-target.js';

/** Moves a handle by this many screen pixels, as a drag of it would. */
type Adjust = (dx: number, dy: number) => void;
/** How a handle reads as a slider: the axis its edge moves on, and what a cross-direction arrow says. */
type Slider = { axis: 'x' | 'y'; cross(): string };
type Hooks = { signal: AbortSignal; options: { root: ShadowRoot | HTMLElement } };

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const registries = new WeakMap<object, ReturnType<typeof create>>();

/**
 * One tab stop for every resize and spacing handle on the canvas, shared by the layers that draw them.
 * Tab and Shift+Tab walk the handles and leave them past either end, arrows change the focused handle
 * by 1 (Shift by 10), and Escape returns focus to the selection.
 */
export function handleKeys(hooks: Hooks) {
  const root = hooks.options.root;
  let registry = registries.get(root);
  if (!registry) registries.set(root, registry = create(hooks));
  return registry;
}

function create(hooks: Hooks) {
  const items = new Map<HTMLElement, { adjust: Adjust; order: number; slider?: Slider }>();
  let current: HTMLElement | undefined, home: HTMLElement | undefined;
  const shown = () => [...items.keys()].filter(node => node.getClientRects().length).sort((a, b) => items.get(a)!.order - items.get(b)!.order);
  const roving = (node?: HTMLElement) => {
    for (const other of items.keys()) other.tabIndex = other === node ? 0 : -1;
  };
  /** Keeps exactly one visible handle in the tab order: the last one used, else the first. */
  const sync = () => {
    const list = shown();
    current = current && list.includes(current) ? current : list[0];
    roving(current);
  };
  const say = (node: HTMLElement, text: string) => node.dispatchEvent(new CustomEvent('palette-announce', { detail: text, bubbles: true, composed: true }));
  const keydown = (event: KeyboardEvent) => {
    const node = event.composedPath()[0] as HTMLElement;
    const item = items.get(node);
    if (!item || event.altKey || event.ctrlKey || event.metaKey) return;
    const arrow = ARROWS[event.key];
    const stop = () => { event.preventDefault(); event.stopImmediatePropagation(); };
    if (event.key === 'Escape') {
      stop();
      home?.focus({ preventScroll: true });
    } else if (event.key === 'Tab') {
      // Tab walks the handles; past the last (or before the first) it leaves them as usual.
      const list = shown(), next = list[list.indexOf(node) + (event.shiftKey ? -1 : 1)];
      if (!next) return;
      stop();
      current = next;
      roving(next);
      next.focus({ preventScroll: true });
    } else if (arrow) {
      stop();
      const step = event.shiftKey ? 10 : 1;
      // An arrow across a slider's axis says which way the edge moves instead of staying silent.
      if (item.slider && (item.slider.axis === 'x') !== (arrow[0] !== 0)) say(node, item.slider.cross());
      else item.adjust(arrow[0] * step, arrow[1] * step);
    }
  };
  // Before Design mode's own arrow and Escape handling, which would move the selection or end it.
  window.addEventListener('keydown', keydown, { capture: true, signal: hooks.signal });
  onFrame('keydown', keydown, { capture: true, signal: hooks.signal }, 'window');
  hooks.options.root.addEventListener('focusin', event => {
    const node = event.target as HTMLElement;
    if (items.has(node)) { current = node; roving(node); }
  }, { signal: hooks.signal });
  return {
    /** Registers a handle; `order` places it among the others. */
    add(node: HTMLElement, order: number, adjust: Adjust, slider?: Slider) {
      node.tabIndex = -1;
      if (slider) {
        node.setAttribute('role', 'slider');
        node.setAttribute('aria-orientation', slider.axis === 'x' ? 'horizontal' : 'vertical');
        node.setAttribute('aria-description', `${slider.axis === 'x' ? 'Left and Right' : 'Up and Down'} change it by 1 pixel, Shift by 10. Tab moves to the next handle, Escape returns to the element.`);
      } else {
        node.setAttribute('role', 'button');
        node.setAttribute('aria-description', 'Arrow keys resize it by 1 pixel, Shift by 10. Tab moves to the next handle, Escape returns to the element.');
      }
      items.set(node, { adjust, order, slider });
    },
    sync,
    /** Where Escape sends focus once no handle is adjusting. */
    home(node: HTMLElement) { home = node; },
  };
}
