import '../styles/phone-result.css';

export type ResultScoreProps = { you: number; opponent: number; outcome: 'win' | 'loss' | 'none' };

/** The score, big. Shown only on the full-screen phone result (phone-result.css); the desktop card already says it in words. */
export function ResultScore({ you, opponent, outcome }: ResultScoreProps) {
  return (
    <p className={`rh-result__score is-${outcome}`}>
      <span className="rh-result__you">{you}</span>
      <span className="rh-result__dash" aria-hidden="true">–</span>
      <span className="rh-result__them">{opponent}</span>
    </p>
  );
}

/** Rating as one stat: the new number, then the change. Phone result only. */
export function ResultRating({ rating, delta }: { rating: number; delta: number }) {
  return (
    <p className="rh-result__stat rh-result__rating">
      <span className="rh-result__label">Rating</span>
      <span className="rh-result__value">
        {rating}
        <span className={`rh-result__delta${delta < 0 ? ' is-down' : ''}`}>{delta < 0 ? `−${Math.abs(delta)}` : `+${delta}`}</span>
      </span>
    </p>
  );
}
