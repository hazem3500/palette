import { onFrame } from './frame-target.js';

/** Moves a handle by this many screen pixels, as a drag of it would. */
type Adjust = (dx: number, dy: number) => void;
/** How a handle reads as a slider: the axis its edge moves on, what a cross-direction arrow says, and a redraw for fine mode. */
type Slider = { axis: 'x' | 'y'; cross(): string; changed(): void };
type Hooks = { signal: AbortSignal; options: { root: ShadowRoot | HTMLElement } };

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const registries = new WeakMap<object, ReturnType<typeof create>>();

/**
 * One tab stop for every resize and spacing handle on the canvas, shared by the layers that draw them.
 * Tab lands on the current handle, arrows move between handles, Shift and an arrow changes the value by 10,
 * Enter or Space turns on fine mode (arrows change it by 1, Shift by 10) and Escape ends it, then leaves the handles.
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
  /** Fine mode shows as data-fine; a button announces it as pressed, a slider says so out loud. */
  const setFine = (node: HTMLElement, on: boolean) => {
    const was = node.hasAttribute('data-fine'), slider = items.get(node)?.slider;
    node.toggleAttribute('data-fine', on);
    if (!slider) { node.setAttribute('aria-pressed', String(on)); return; }
    if (was !== on) { say(node, on ? 'Fine adjust on, arrows change it by 1' : 'Fine adjust off'); slider.changed(); }
  };
  const keydown = (event: KeyboardEvent) => {
    const node = event.composedPath()[0] as HTMLElement;
    const item = items.get(node);
    if (!item || event.altKey || event.ctrlKey || event.metaKey) return;
    const arrow = ARROWS[event.key];
    const fine = node.hasAttribute('data-fine');
    const stop = () => { event.preventDefault(); event.stopImmediatePropagation(); };
    if (event.key === 'Escape') {
      stop();
      if (fine) setFine(node, false);
      else home?.focus({ preventScroll: true });
    } else if (event.key === 'Enter' || event.key === ' ') {
      stop();
      setFine(node, !fine);
    } else if (arrow && (event.shiftKey || fine)) {
      stop();
      const step = event.shiftKey ? 10 : 1;
      // An arrow across a slider's axis says which way the edge moves instead of staying silent.
      if (item.slider && (item.slider.axis === 'x') !== (arrow[0] !== 0)) say(node, item.slider.cross());
      else item.adjust(arrow[0] * step, arrow[1] * step);
    } else if (arrow || event.key === 'Home' || event.key === 'End') {
      stop();
      const list = shown(), at = list.indexOf(node);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? list.length - 1 : (at + (arrow![0] + arrow![1] > 0 ? 1 : -1) + list.length) % list.length;
      setFine(node, false);
      current = list[next];
      roving(current);
      current?.focus({ preventScroll: true });
    }
  };
  // Before Design mode's own arrow and Escape handling, which would move the selection or end it.
  window.addEventListener('keydown', keydown, { capture: true, signal: hooks.signal });
  onFrame('keydown', keydown, { capture: true, signal: hooks.signal }, 'window');
  hooks.options.root.addEventListener('focusin', event => {
    const node = event.target as HTMLElement;
    if (items.has(node)) { current = node; roving(node); }
  }, { signal: hooks.signal });
  hooks.options.root.addEventListener('focusout', event => { const node = event.target as HTMLElement; if (items.has(node)) setFine(node, false); }, { signal: hooks.signal });
  return {
    /** Registers a handle; `order` places it among the others. */
    add(node: HTMLElement, order: number, adjust: Adjust, slider?: Slider) {
      node.tabIndex = -1;
      if (slider) {
        node.setAttribute('role', 'slider');
        node.setAttribute('aria-orientation', slider.axis === 'x' ? 'horizontal' : 'vertical');
        node.setAttribute('aria-description', `Shift and ${slider.axis === 'x' ? 'Left or Right' : 'Up or Down'} changes it by 10, or press Enter first for steps of 1. Arrows alone move between handles.`);
      } else {
        node.setAttribute('role', 'button');
        node.setAttribute('aria-pressed', 'false');
        node.setAttribute('aria-description', 'Arrow keys move between handles. Shift and an arrow changes the size, or Enter first for steps of 1.');
      }
      items.set(node, { adjust, order, slider });
    },
    sync,
    /** Where Escape sends focus once no handle is adjusting. */
    home(node: HTMLElement) { home = node; },
  };
}
