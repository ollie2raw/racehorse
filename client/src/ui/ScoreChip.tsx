import type { ReactNode } from 'react';
import './scoreChip.css';

export type ScoreChipTone = 'you' | 'bot' | 'notice';

type ScoreChipProps = {
  tone: ScoreChipTone;
  visible: boolean;
  children: ReactNode;
  /** Present for the live-region chip (bot match); omitted (chip is aria-hidden) when the existing live region in LiveMatchScreen already announces the score. */
  announce?: string;
};

/** The shared `+N` score callout: one chip for the bot match and multiplayer, so motion and reduced-motion live in one stylesheet. */
export function ScoreChip({ tone, visible, children, announce }: ScoreChipProps) {
  const className = `rh-score-chip rh-score-chip--${tone}${visible ? ' is-visible' : ''}`;
  if (announce === undefined) {
    return (
      <div className={className} data-ui="score-toast" aria-hidden="true">
        {children}
      </div>
    );
  }
  return (
    <div className={className} data-ui="score-toast" role="status" aria-live="polite" aria-label={announce}>
      {children}
    </div>
  );
}

/** Splits a message so its `+N` points can be set larger; text around it is kept as is. */
export function ScoreChipMessage({ message }: { message: string }) {
  const match = message.match(/\+\d+/);
  if (!match || typeof match.index !== 'number') return <span className="rh-score-chip__value rh-score-chip__value--text">{message}</span>;
  const end = match.index + match[0].length;
  return (
    <span className="rh-score-chip__value rh-score-chip__value--text">
      {message.slice(0, match.index)}
      <span className="rh-score-chip__points">{match[0]}</span>
      {message.slice(end)}
    </span>
  );
}
