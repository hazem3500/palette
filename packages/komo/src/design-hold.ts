let held = 0;
const listeners = new Set<() => void>();
const once = new Set<() => void>();
const later = (run: () => void) => requestAnimationFrame(() => setTimeout(run));

/** True while a spacing or resize handle is held down: per-move work waits for the release. */
export const handleHeld = () => held > 0;

/** Marks a handle as held; the returned function releases it once and tells the release listeners. */
export function holdHandle() {
  held++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (!--held) queueMicrotask(() => {
      if (held) return;
      const due = [...once];
      once.clear();
      for (const listener of due) listener();
      // The release's own redraw takes the next frame; each listener catches up in a task of its own after it, one per frame.
      const queue = [...listeners];
      // A new hold takes over the queue; its release runs every listener again.
      const step = () => { if (held) return; queue.shift()?.(); if (queue.length) later(step); };
      later(step);
    });
  };
}

export function onHandleRelease(listener: () => void, signal: AbortSignal) {
  listeners.add(listener);
  signal.addEventListener("abort", () => listeners.delete(listener), { once: true });
}

/** Runs `listener` once after the current hold ends, or now when no handle is held; asking again mid-hold still runs it once. */
export function afterHandleRelease(listener: () => void) {
  if (held) once.add(listener); else listener();
}

// Reading the window's size after a write forces layout; a held handle's frames reuse its first reading.
let view: { left: number; top: number; right: number; bottom: number } | undefined;
/** The window as bounds: read fresh, or once per hold while a handle is held. */
export function viewBounds() {
  if (held) return view ??= { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  view = undefined;
  return { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
}

/** Clip a fixed canvas layer to Frame's viewport, leaving normal canvas hit areas intact. */
export function frameClip(bounds: ReturnType<typeof viewBounds> | undefined) {
  return bounds
    ? `inset(${bounds.top}px calc(100% - ${bounds.right}px) calc(100% - ${bounds.bottom}px) ${bounds.left}px)`
    : "";
}
