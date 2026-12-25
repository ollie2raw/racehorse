import { ScoreChip } from '../../../ui/ScoreChip.tsx';
import type { BotMatchViewScoreToast } from '../../view-model/botMatchViewModelTypes.ts';

type BotMatchScoreToastOverlayProps = {
  scoreToast: BotMatchViewScoreToast;
};

function parsePoints(message: string): number | null {
  const pointsMatch = message.match(/\+(\d+)/);
  return pointsMatch ? Number(pointsMatch[1]) : null;
}

export function BotMatchScoreToastOverlay({ scoreToast }: BotMatchScoreToastOverlayProps) {
  const points = scoreToast.points ?? parsePoints(scoreToast.message);

  return (
    <ScoreChip
      key={scoreToast.eventId}
      tone={scoreToast.kind === 'notice' ? 'notice' : scoreToast.tone === 'you' ? 'you' : 'bot'}
      visible={scoreToast.visible}
      announce={scoreToast.message}
    >
      {typeof points === 'number' ? (
        <span className="rh-score-chip__value">+{points}</span>
      ) : (
        <span className="rh-score-chip__value rh-score-chip__value--text">{scoreToast.message}</span>
      )}
    </ScoreChip>
  );
}
