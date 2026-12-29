import '../styles/phone-result.css';

// Two one-shot leaves on a finished game: nothing re-renders them, so the compiler's cache code would only add to the download.
export type ResultScoreProps = { you: number; opponent: number; outcome: 'win' | 'loss' | 'none' };

/** The score, big. Shown only on the full-screen phone result (phone-result.css); the desktop card already says it in words. */
export function ResultScore({ you, opponent, outcome }: ResultScoreProps) {
  'use no memo';
  return (
    <p className={`rh-result__score is-${outcome}`} role="img" aria-label={`You ${you}, opponent ${opponent}`}>
      <span>{you}</span>
      <i>–</i>
      <span>{opponent}</span>
    </p>
  );
}

/** Rating as one stat: the new number, then the change. Phone result only. */
export function ResultRating({ rating, delta }: { rating: number; delta: number }) {
  'use no memo';
  return (
    <p className="rh-result__stat">
      <span>Rating</span>
      <b>
        {rating} <i className={delta < 0 ? 'is-down' : undefined}>{delta < 0 ? '−' : '+'}{Math.abs(delta)}</i>
      </b>
    </p>
  );
}
