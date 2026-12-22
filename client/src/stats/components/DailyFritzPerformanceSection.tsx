import type { PlayerIdentityModel } from '../../identity/playerIdentityTypes';
import { hasModeActivity } from '../statsDerivations';
import { StatsFigure, StatsFigureGrid, StatsModeCard } from './StatsModeCard';

const DASH = '—';

/**
 * Daily Fritz.
 *
 * `model.dailyFritz` was loaded on every render of this page and shown
 * nowhere — the one mode with a daily ritual and a leaderboard had no section.
 */
export function DailyFritzPerformanceSection({
  dailyFritz,
}: {
  dailyFritz: PlayerIdentityModel['dailyFritz'];
}) {
  const played = hasModeActivity([dailyFritz.completions, dailyFritz.wins, dailyFritz.bestMargin]);

  return (
    <StatsModeCard
      accent="gold"
      eyebrow="Daily Fritz"
      title="The daily set"
      empty={played ? null : "Play today's set to start a record here."}
    >
      <StatsFigureGrid>
        <StatsFigure
          tone="accent"
          value={dailyFritz.completions ?? DASH}
          label="sets completed (last 10)"
        />
        <StatsFigure value={dailyFritz.wins ?? DASH} label="sets won" />
        <StatsFigure value={dailyFritz.bestFinish ?? DASH} label="today's finish" />
        <StatsFigure value={dailyFritz.bestMargin == null ? DASH : dailyFritz.bestMargin < 0 ? `\u2212${Math.abs(dailyFritz.bestMargin)}` : dailyFritz.bestMargin} label="best set margin (last 10)" />
      </StatsFigureGrid>
    </StatsModeCard>
  );
}
