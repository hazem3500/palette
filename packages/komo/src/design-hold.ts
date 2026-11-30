let held = 0;
const listeners = new Set<() => void>();

/** True while a spacing or resize handle is held down: per-move work waits for the release. */
export const handleHeld = () => held > 0;

/** Marks a handle as held; the returned function releases it once and tells the release listeners. */
export function holdHandle() {
  held++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (!--held) queueMicrotask(() => { if (!held) for (const listener of listeners) listener(); });
  };
}

export function onHandleRelease(listener: () => void, signal: AbortSignal) {
  listeners.add(listener);
  signal.addEventListener("abort", () => listeners.delete(listener), { once: true });
}
