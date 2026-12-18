/**
 * The idle forfeit warning the server last sent to this player (display only). Kept apart from the banner component so the
 * socket code that records it never pulls in the banner's stylesheet (plain-Node behavior tests import that socket code).
 */
let warning: { seat: string; at: number } | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

export const recordIdleWarning = (seat: string, ms: number) => {
  warning = { seat, at: Date.now() + ms };
  notify();
};
export const clearIdleWarning = () => {
  if (warning) {
    warning = null;
    notify();
  }
};

// One tick a second while anything is mounted; the snapshot is whole seconds left, so nothing re-renders unless it changes.
export const subscribeIdleWarning = (fn: () => void) => {
  listeners.add(fn);
  const tick = setInterval(fn, 1000);
  return () => {
    listeners.delete(fn);
    clearInterval(tick);
  };
};

export const idleWarningSecondsLeft = (you: string): number =>
  warning?.seat === you ? Math.ceil((warning.at - Date.now()) / 1000) : 0;
