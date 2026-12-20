import { Button } from '../components/primitives';
import './RoomRecoveryBar.css';

export type RoomRecoveryBarState = 'reconnecting' | 'resyncing' | 'failed';

export interface RoomRecoveryBarProps {
  state: RoomRecoveryBarState;
  /** Server or recovery-machine note, shown after the headline (not while plainly reconnecting). */
  message?: string;
  onRetry: () => void;
}

/** The "our own connection dropped" bar. Laid out by the HUD rail's notice column (InGameBoardHud), not positioned here. */
export function RoomRecoveryBar({ state, message, onRetry }: RoomRecoveryBarProps) {
  const failed = state === 'failed';
  return (
    <div className={`rh-room-recovery${failed ? ' rh-room-recovery--failed' : ''}`} role="status">
      <span className="rh-room-recovery__dot" />
      <span>
        {state === 'reconnecting'
          ? 'Connection lost — reconnecting…'
          : state === 'resyncing'
            ? 'Syncing room…'
            : "Connection lost. Refresh the page if the game doesn't resume."}
      </span>
      {message && state !== 'reconnecting' && <span className="rh-room-recovery__note">{message}</span>}
      {failed && (
        <Button variant="outline" size="sm" className="rh-room-recovery__retry" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}
