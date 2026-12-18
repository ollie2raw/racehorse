import { useSyncExternalStore } from 'react';
import { idleWarningSecondsLeft, subscribeIdleWarning } from './idleWarningStore';
import './OpponentDisconnectBanner.css';

/**
 * Idle forfeit warning (rated Quick Match): the server warns the seat to move at 2:00 of no move and forfeits it at 3:00; this
 * shows the minute left. Display only. Cleared by the next applied game state (a move, or the state sent after a reconnect) or
 * by its own countdown running out.
 */
export function IdleForfeitBanner({ you }: { you: string }) {
  const s = useSyncExternalStore(subscribeIdleWarning, () => idleWarningSecondsLeft(you));
  return s > 0 ? (
    <div className="rh-opp-disconnect" role="timer">
      <span className="rh-opp-disconnect__text">
        Make your move or you forfeit in {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}
      </span>
    </div>
  ) : null;
}
