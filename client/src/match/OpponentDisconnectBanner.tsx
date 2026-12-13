import './OpponentDisconnectBanner.css';

export interface OpponentDisconnectBannerProps {
  /** Server-supplied copy. Empty or missing renders nothing. No countdown is ever shown: the server sends no deadline. */
  message?: string | null;
}

/**
 * Non-blocking status banner shown while the opponent is disconnected. Layout lives in the stylesheet so it can wrap,
 * respect the safe area and compact on short landscape phones; it never intercepts pointer events.
 */
export function OpponentDisconnectBanner({ message }: OpponentDisconnectBannerProps) {
  if (!message) return null;
  return (
    <div className="rh-opp-disconnect" role="status" aria-live="polite">
      <span className="rh-opp-disconnect__dot" aria-hidden="true" />
      <span className="rh-opp-disconnect__text">{message}</span>
    </div>
  );
}
