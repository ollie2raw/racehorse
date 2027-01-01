import type { PlayerIdentityModel } from '../playerIdentityTypes';
import { PROVISIONAL_NOTE } from '../../ranking/displayRating';
import { AnimatedScore } from '../../components/AnimatedScore';

type Props = { competitive: PlayerIdentityModel['competitive'] };

// Glicko ratings are fractional (e.g. 1779.968); show whole points.
const value = (number: number | null) =>
  number == null ? '—' : <AnimatedScore value={number} from={0} format={(n) => Math.round(n).toLocaleString()} />;

export function PlayerCompetitiveSummary({ competitive }: Props) {
  // Only what is known: an unknown streak is left out, not shown as a dash.
  const facts = ([
    [competitive.wins, 'wins vs players'],
    [competitive.losses, 'losses vs players'],
    [competitive.rankedGames, 'rated games, Fritz included'],
    [competitive.currentStreak, 'current streak'],
    [competitive.bestStreak, 'best streak'],
  ] as const).filter(([number]) => number != null);
  return (
    <section className="identity-section identity-competitive" aria-labelledby="identity-competitive-title">
      <h2 id="identity-competitive-title" className="sr-only">Rating and record</h2>
      <div className="identity-competitive__lead">
        <div className="identity-rating-block">
          <span className="identity-stat-label">Rating</span>
          <strong>{value(competitive.rating)}</strong>
          {competitive.provisional === true && (
            <>
              <span className="identity-provisional">Provisional</span>
              <small className="identity-provisional-note">{PROVISIONAL_NOTE}</small>
            </>
          )}
        </div>
        <div className="identity-rating-block identity-rating-block--secondary">
          <span className="identity-stat-label">Peak</span>
          <strong>{value(competitive.peakRating)}</strong>
        </div>
        {competitive.globalRank != null && (
          <div className="identity-rating-block identity-rating-block--secondary">
            <span className="identity-stat-label">Global rank</span>
            <strong>#{competitive.globalRank.toLocaleString()}</strong>
          </div>
        )}
        <div className="identity-rating-block identity-rating-block--secondary">
          <span className="identity-stat-label">Win rate vs players</span>
          <strong>{competitive.winRate == null ? '—' : `${competitive.winRate.toFixed(1)}%`}</strong>
        </div>
      </div>
      {facts.length > 0 && (
        <div className="identity-fact-row">
          {facts.map(([number, label]) => <span key={label}><b>{number}</b> {label}</span>)}
        </div>
      )}
    </section>
  );
}
