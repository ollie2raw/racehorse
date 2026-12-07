import { StatValue } from './primitives';
import { summariseSeries, type SeriesTally } from '../match/seriesTally';
import './SeriesStrip.css';

export type SeriesStripProps = {
  tally: SeriesTally;
  opponentLabel: string;
};

/**
 * The running record against this opponent, shown on the result so "Rematch" has something at stake.
 * Renders nothing until a game has been played. Shared by the Play vs Fritz and multiplayer results.
 */
export function SeriesStrip({ tally, opponentLabel }: SeriesStripProps) {
  const summary = summariseSeries(tally, opponentLabel);
  if (!summary) return null;
  const { wins, losses } = tally;
  return (
    <section
      className={`rh-series rh-series--${summary.lead}`}
      role="status"
      aria-label={`Series against ${opponentLabel}: you ${wins}, ${opponentLabel} ${losses}`}
    >
      <p className="rh-series__label">Series</p>
      <div className="rh-series__score">
        <StatValue
          value={wins}
          label="You"
          size="sm"
          accent={summary.lead === 'you' ? 'var(--tier-rookie)' : undefined}
        />
        <span className="rh-series__dash" aria-hidden="true">
          –
        </span>
        <StatValue
          value={losses}
          label={opponentLabel}
          size="sm"
          accent={summary.lead === 'opponent' ? 'var(--tier-elite)' : undefined}
        />
      </div>
      <p className="rh-series__hint">{summary.hint}</p>
    </section>
  );
}
