import { useEffect, useState, useSyncExternalStore } from 'react';
import './OpponentDisconnectBanner.css';

/**
 * Idle forfeit warning (rated Quick Match). The server warns the seat to move at 2:00 of no move and forfeits it at 3:00; this
 * shows the minute that is left. Display only: the server's clock decides. It goes away on the next applied game state (a move,
 * or the state sent after a reconnect) and, failing that, when its own countdown runs out.
 */
let warning: { seat: string; at: number } | null = null;
const listeners = new Set<() => void>();
const set = (next: typeof warning) => {
  warning = next;
  listeners.forEach((fn) => fn());
};

export const recordIdleWarning = (seat: string, forfeitInMs: number) => set({ seat, at: Date.now() + forfeitInMs });
export const clearIdleWarning = () => {
  if (warning) set(null);
};

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
const snapshot = () => warning;

export function IdleForfeitBanner({ you }: { you: string }) {
  const w = useSyncExternalStore(subscribe, snapshot, snapshot);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!w) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [w]);
  const left = w && w.seat === you ? Math.ceil((w.at - Math.max(now, Date.now() - 1000)) / 1000) : 0;
  if (left <= 0) return null;
  return (
    <div className="rh-opp-disconnect" role="status" aria-live="off">
      <span className="rh-opp-disconnect__dot" aria-hidden="true" />
      <span className="rh-opp-disconnect__text">
        Make your move or you forfeit in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
      </span>
    </div>
  );
}
