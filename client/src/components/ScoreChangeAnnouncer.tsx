import { useEffect, useRef, useState } from 'react';
import { buildScoreAnnouncement } from './scoreAnnouncementCopy';

/** Long enough to merge a play's points with the hand-end bonus that follows it, short enough to feel immediate. */
const SETTLE_MS = 400;

interface ScorePair {
  you: number;
  opponent: number;
}

/**
 * Returns the sentence to announce after the match score changes, or '' before any change.
 *
 * It reads the real score values, not the count-up the HUD draws, so one change is one message with the final
 * numbers. The first values seen (mount, rehydration, `enabled` turning back on) are the baseline and are never
 * announced; a score that goes down means a new match and re-baselines silently.
 */
export function useScoreChangeAnnouncement(you: number, opponent: number, opponentLabel: string, enabled = true): string {
  const [message, setMessage] = useState('');
  const baseline = useRef<ScorePair | null>(null);

  useEffect(() => {
    if (!enabled) {
      baseline.current = null;
      return undefined;
    }
    const base = baseline.current;
    if (!base || you < base.you || opponent < base.opponent) {
      baseline.current = { you, opponent };
      return undefined;
    }
    if (you === base.you && opponent === base.opponent) return undefined;
    const timer = setTimeout(() => {
      baseline.current = { you, opponent };
      setMessage(buildScoreAnnouncement({ you, opponent, youDelta: you - base.you, opponentDelta: opponent - base.opponent }, opponentLabel));
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [you, opponent, opponentLabel, enabled]);

  return message;
}

export interface ScoreChangeAnnouncerProps {
  you: number;
  opponent: number;
  opponentLabel: string;
  enabled?: boolean;
}

/** The one polite live region a match screen uses for score changes. Visually hidden; the HUD digits stay as they are. */
export function ScoreChangeAnnouncer({ you, opponent, opponentLabel, enabled = true }: ScoreChangeAnnouncerProps) {
  const message = useScoreChangeAnnouncement(you, opponent, opponentLabel, enabled);
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-ui="score-announcer"
      style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}
    >
      {message}
    </div>
  );
}
