import { useSyncExternalStore } from 'react';
import './OpponentDisconnectBanner.css';

/**
 * Idle forfeit warning (rated Quick Match): the server warns the seat to move at 2:00 of no move and forfeits it at 3:00; this
 * shows the minute left. Display only. Cleared by the next applied game state (a move, or the state sent after a reconnect) or
 * by its own countdown running out.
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
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  const tick = setInterval(fn, 1000);
  return () => {
    listeners.delete(fn);
    clearInterval(tick);
  };
};

export function IdleForfeitBanner({ you }: { you: string }) {
  const s = useSyncExternalStore(subscribe, () => (warning?.seat === you ? Math.ceil((warning.at - Date.now()) / 1000) : 0));
  return s > 0 ? (
    <div className="rh-opp-disconnect" role="status">
      <span className="rh-opp-disconnect__text">
        Make your move or you forfeit in {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}
      </span>
    </div>
  ) : null;
}
