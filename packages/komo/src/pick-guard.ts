import { textEntry } from "./dom.js";
import { onFrame } from "./frame-target.js";

const presses = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "auxclick", "dblclick", "contextmenu"];
// Cancelling a touch would also stop the page scrolling under the finger; the presses above already cover what a tap does.
const touches = ["touchstart", "touchend"];
const keys = ["keydown", "keypress", "keyup"];

/**
 * While the reviewer picks an element, the page under the pick must not act on it.
 * The catcher takes the press, but the click after it, a tap's late mouse events and Enter or
 * Space on a focused page control still reach the app: a Stop timer button really stopped the timer.
 * These capture listeners on the page's window and Frame's viewport window run before any app
 * listener and swallow those events. `release()` keeps them up through the click that ends a pick.
 */
export function guardPicks(host: Element, picking: () => boolean, signal: AbortSignal) {
  let tail: ReturnType<typeof setTimeout> | undefined;
  const settle = () => {
    clearTimeout(tail);
    tail = undefined;
  };
  const guard = (event: Event) => {
    const armed = picking();
    if (!armed && !tail) return;
    // The click that ends a pick ends the wait, wherever it lands.
    if (!armed && event.type === "click") settle();
    if (event.composedPath().includes(host)) return;
    // Not `instanceof`: events in Frame's viewport iframe come from its own window.
    if (keys.includes(event.type)) {
      const { key } = event as KeyboardEvent;
      if (!armed || (key !== "Enter" && key !== " ") || textEntry(event.composedPath()[0])) return;
    }
    if (!touches.includes(event.type)) event.preventDefault();
    event.stopImmediatePropagation();
  };
  const options = { capture: true, passive: false, signal };
  for (const type of [...presses, ...touches, ...keys]) {
    window.addEventListener(type, guard, options);
    onFrame(type, guard, options, "window");
  }
  signal.addEventListener("abort", settle);
  return {
    /** A pick just ended: its click, and a tap's mouse events, follow within a moment. */
    release() {
      settle();
      tail = setTimeout(settle, 500);
    },
  };
}
