import { HistoricalGameReviewPortal } from '../modules/review/HistoricalGameReviewPortal';
import { hidesReviewSurfaces } from '../config/reviewSurface';
import { useMemo } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import LayoutScreen from '../ui/LayoutScreen';
import { useAsyncData } from '../hooks/useAsyncData';
import { usePageTitle } from '../utils/usePageTitle';
import { fetchRatingHistory, fetchRankingLeaderboard, type LeaderboardEntry, type RatingHistoryResponse } from './api';

interface RatingHistoryPageProps {
  userId: string | null;
  username: string | null;
  onBack: () => void;
  /** Opens the dedicated Games page (the full archive). */
  onOpenGames?: () => void;
}

type HistoryPoint = {
  gameNumber: number;
  playedAt: string;
  rating: number;
  lower: number;
  band: number;
  delta: number;
  opponentLabel: string;
  resultLabel: string;
  isFritz: boolean;
  /** "Peak" / "Now" beside the two points worth finding. */
  mark?: string;
};

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatDelta(delta: number): string {
  const rounded = Math.round(delta);
  return `${rounded > 0 ? '+' : ''}${rounded}`;
}

/**
 * Y-axis bounds from the confidence band (rating ± RD), padded by 20 and rounded out to the next 20 so the ticks read as whole steps.
 * recharts' 'dataMin' also counts the stacked band's 0 base, which pinned the
 * axis at -20 and squashed every rating into the top of the chart.
 */
export function ratingAxisDomain(points: ReadonlyArray<Pick<HistoryPoint, 'lower' | 'band'>>): [number, number] {
  if (points.length === 0) return [0, 0];
  const lows = points.map((point) => point.lower);
  const highs = points.map((point) => point.lower + point.band);
  return [Math.floor(Math.min(...lows) / 20 - 1) * 20, Math.ceil(Math.max(...highs) / 20 + 1) * 20];
}

function buildChartData(history: RatingHistoryResponse | null): HistoryPoint[] {
  if (!history) return [];
  const ratings = history.games.map((game) => game.rating_after);
  const high = Math.max(...ratings);
  const highIndex = ratings.lastIndexOf(high);
  // The list can be shorter than the career, so its highest point is only called the peak when it is.
  const highName = Math.round(high) >= Math.round(history.peakRating) ? 'Peak' : 'High';
  return history.games.map((game, index) => {
    const names = [index === highIndex && highName, index === ratings.length - 1 && 'Now'].filter(Boolean);
    const lower = game.rating_after - game.rd_after;
    return {
      gameNumber: index + 1,
      playedAt: game.played_at,
      rating: game.rating_after,
      lower,
      band: game.rd_after * 2,
      delta: game.delta,
      opponentLabel: game.is_fritz ? 'Fritz' : 'Multiplayer',
      resultLabel: `${game.player_score}-${game.opponent_score}`,
      isFritz: game.is_fritz,
      mark: names.length ? names.join(' · ') : undefined,
    };
  });
}

/** One game on the line: a small dot in its mode's colour, or a large labelled one for the peak and the latest game. */
function RatingDot({ cx, cy, index, payload, count }: { cx?: number; cy?: number; index?: number; payload?: HistoryPoint; count: number }) {
  if (cx == null || cy == null || !payload) return null;
  const { mark } = payload;
  if (!mark) return count > 60 ? null : <circle cx={cx} cy={cy} r={3} fill={payload.isFritz ? 'var(--tier-standard)' : 'var(--accent-green)'} />;
  const isPeak = mark[0] !== 'N';
  const color = isPeak ? 'var(--tier-elite)' : 'var(--text-primary)';
  const anchor = index === 0 ? 'start' : index! > count * 0.85 ? 'end' : 'middle';
  return (
    <g>
      <circle cx={cx} cy={cy} r={6} fill={color} stroke="var(--bg-obsidian)" strokeWidth={2} />
      <text x={cx} y={isPeak ? cy - 13 : cy + 23} textAnchor={anchor} fill={color} fontSize={13} fontWeight={700}>
        {mark} {Math.round(payload.rating).toLocaleString()}
      </text>
    </g>
  );
}

const KEY = [['var(--tier-standard)', 'Fritz'], ['var(--accent-green)', 'Multiplayer'], ['rgba(148,163,184,0.45)', 'Likely range']];

export default function RatingHistoryPage({
  userId,
  username,
  onBack,
  onOpenGames,
}: RatingHistoryPageProps) {
  usePageTitle('Rating History');
  const { data: history, loading, error } = useAsyncData<RatingHistoryResponse | null>(
    async () => {
      if (!userId) return null;
      const result = await fetchRatingHistory(userId);
      if (result.error) throw new Error(result.error);
      return result.data;
    },
    [userId],
    { enabled: Boolean(userId), errorMessage: 'Unable to load rating history.' },
  );

  const { data: leaderboardData } = useAsyncData(
    async () => (await fetchRankingLeaderboard(20)).data,
    [],
  );
  const leaderboard: LeaderboardEntry[] = leaderboardData?.leaderboard ?? [];
  const leaderboardUnavailable = Boolean(leaderboardData?.leaderboard_load_failed);

  const displayHistory = userId ? history ?? null : null;
  const displayLoading = userId ? loading : false;
  const displayError = userId ? error : 'Sign in to view your rating history.';

  const chartData = useMemo(() => buildChartData(displayHistory), [displayHistory]);
  const yDomain = useMemo(() => ratingAxisDomain(chartData), [chartData]);

  const stats = useMemo(() => {
    const games = displayHistory?.games ?? [];
    let fritzWins = 0;
    let fritzLosses = 0;
    let multiplayerWins = 0;
    let multiplayerLosses = 0;

    for (const game of games) {
      const won = game.player_score > game.opponent_score;
      if (game.is_fritz) {
        if (won) fritzWins += 1;
        else fritzLosses += 1;
      } else {
        if (won) multiplayerWins += 1;
        else multiplayerLosses += 1;
      }
    }

    return {
      totalGames: games.length,
      fritzWins,
      fritzLosses,
      multiplayerWins,
      multiplayerLosses,
    };
  }, [displayHistory]);

  const heading = username ? `@${username}` : 'Your rating';

  return (
    <LayoutScreen
      // Not `mode-home-screen`: premium-theme.css sizes that class's header and content to min(1000px, 94vw) !important,
      // which ignores the shell's own padding and pushed this page's column 17px past the right edge of a 390px phone.
      className="screen lobby-screen mode-subpage-screen rating-history-screen"
      headingLevel={1}
      title="Rating History"
      subtitle={`Glicko-2 progression for ${heading}`}
      contentClassName="screen-shell rating-history-content"
    >
      <div
        className="rating-history-body"
        style={{
          width: '100%',
          display: 'grid',
          gap: 14,
        }}
      >
        <div
          className="rating-history-chart-card"
          style={{
            borderRadius: 18,
            border: '1px solid rgba(236,252,245,0.12)',
            background: 'linear-gradient(180deg, rgba(11,18,29,0.96), rgba(8,13,22,0.98))',
            boxShadow: '0 18px 42px rgba(0,0,0,0.28)',
            padding: '18px 18px 14px',
            minHeight: chartData.length > 0 ? 360 : 240,
            display: 'grid',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: '4px 16px' }}>
            <h3 style={{ margin: 0, color: 'rgba(241,248,245,0.96)' }}>Rating progression</h3>
            {chartData.length > 0 && (
              <div style={{ display: 'flex', gap: 14, color: 'rgba(191,213,223,0.8)', fontSize: 12 }}>
                {KEY.map(([color, label]) => (
                  <span key={label} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <i style={{ width: 8, height: 8, borderRadius: 4, background: color }} />
                    {label}
                  </span>
                ))}
              </div>
            )}
          </div>

          {displayLoading && <p style={{ margin: 0, color: 'rgba(223,236,244,0.86)' }}>Loading rating history...</p>}
          {displayError && <p style={{ margin: 0, color: 'var(--accent-red)' }}>{displayError}</p>}
          {!displayLoading && !displayError && chartData.length === 0 && userId && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, padding: '32px 16px', textAlign: 'center' }}>
              <div style={{ fontSize: '2.4rem', lineHeight: 1 }} aria-hidden="true">🏆</div>
              <p style={{ margin: 0, color: 'rgba(241,248,245,0.92)', fontWeight: 700, fontSize: '1.05rem' }}>
                No rated games yet
              </p>
              <p style={{ margin: 0, color: 'rgba(191,213,223,0.72)', fontSize: '0.92rem', maxWidth: 280 }}>
                Play your first ranked game to see your Glicko-2 rating history here.
              </p>
            </div>
          )}

          {!displayLoading && !displayError && chartData.length > 0 && (
            <div className="rating-history-chart" style={{ width: '100%', height: 290 }}>
              <ResponsiveContainer>
                <ComposedChart data={chartData} margin={{ top: 22, right: 14, bottom: 8, left: -8 }}>
                  <defs>
                    <linearGradient id="ratingHistoryFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--tier-standard)" stopOpacity={0.42} />
                      <stop offset="100%" stopColor="var(--tier-standard)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="rgba(148,163,184,0.10)" vertical={false} />
                  <XAxis
                    dataKey="gameNumber"
                    tick={{ fill: 'rgba(191,213,223,0.72)', fontSize: 12 }}
                    axisLine={{ stroke: 'rgba(148,163,184,0.2)' }}
                    tickLine={false}
                    label={{ value: 'Game', position: 'insideBottom', offset: -4, fill: 'rgba(191,213,223,0.72)', className: 'rating-history-x-label' }}
                  />
                  <YAxis
                    tick={{ fill: 'rgba(191,213,223,0.72)', fontSize: 12 }}
                    axisLine={{ stroke: 'rgba(148,163,184,0.2)' }}
                    tickLine={false}
                    domain={yDomain}
                    allowDataOverflow
                    tickCount={5}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 12,
                      border: '1px solid rgba(236,252,245,0.12)',
                      background: 'rgba(11,18,29,0.96)',
                      boxShadow: '0 16px 40px rgba(0,0,0,0.32)',
                      color: 'rgba(241,248,245,0.96)',
                    }}
                    content={(props: {
                      active?: boolean;
                      label?: number | string;
                      payload?: ReadonlyArray<{ payload?: HistoryPoint }>;
                    }) => {
                      const { active, payload } = props;
                      if (!active || !payload?.length) return null;
                      const point = payload[0]?.payload;
                      if (!point) return null;
                      return (
                        <div>
                          <div style={{ fontWeight: 700, marginBottom: 6 }}>
                            Game {point.gameNumber} • {formatDate(point.playedAt)}
                          </div>
                          <div style={{ color: 'rgba(191,213,223,0.82)' }}>{point.opponentLabel}</div>
                          <div>Score: {point.resultLabel}</div>
                          <div>Rating: {Math.round(point.rating)}</div>
                          <div>Delta: {formatDelta(point.delta)}</div>
                        </div>
                      );
                    }}
                  />
                  <Area dataKey="lower" stackId="ci" stroke="none" fill="transparent" activeDot={false} isAnimationActive={false} />
                  <Area dataKey="band" stackId="ci" stroke="none" fill="rgba(148,163,184,0.1)" activeDot={false} isAnimationActive={false} />
                  <Area
                    type="monotone"
                    dataKey="rating"
                    stroke="var(--tier-standard)"
                    strokeWidth={3}
                    fill="url(#ratingHistoryFill)"
                    isAnimationActive={false}
                    dot={(props: object) => <RatingDot key={(props as { index: number }).index} {...props} count={chartData.length} />}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div
          className="rating-history-stats"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            gap: 12,
          }}
        >
          {[
            {
              label: 'Current Rating',
              value: displayHistory ? Math.round(displayHistory.currentRating).toLocaleString() : '—',
              accent: 'var(--text-primary)',
              note: displayHistory?.provisional ? 'Provisional' : 'Established',
            },
            {
              label: 'Peak Rating',
              value: displayHistory ? Math.round(displayHistory.peakRating).toLocaleString() : '—',
              accent: 'var(--tier-elite)',
              note: 'Career high',
            },
            {
              label: 'Total Games',
              value: stats.totalGames.toLocaleString(),
              accent: 'var(--text-primary)',
              note: 'Rated results only',
            },
            {
              label: 'Fritz W/L',
              value: `${stats.fritzWins}-${stats.fritzLosses}`,
              accent: 'var(--text-primary)',
              note: 'Bot matches',
            },
            {
              label: 'Multiplayer W/L',
              value: `${stats.multiplayerWins}-${stats.multiplayerLosses}`,
              accent: 'var(--text-primary)',
              note: 'Human matches',
            },
          ].map((card) => (
            <div
              key={card.label}
              style={{
                borderRadius: 16,
                border: '1px solid rgba(236,252,245,0.12)',
                background: 'linear-gradient(180deg, rgba(13,19,31,0.95), rgba(8,13,22,0.98))',
                padding: '16px 18px',
                boxShadow: '0 14px 34px rgba(0,0,0,0.22)',
                display: 'grid',
                gap: 6,
              }}
            >
              <span style={{ fontSize: '0.82rem', letterSpacing: '0.06em', textTransform: 'uppercase', color: 'rgba(191,213,223,0.64)' }}>
                {card.label}
              </span>
              <span style={{ fontSize: '1.8rem', fontWeight: 800, color: card.accent }}>{card.value}</span>
              <span style={{ fontSize: '0.9rem', color: 'rgba(223,236,244,0.78)' }}>{card.note}</span>
            </div>
          ))}
        </div>

        <div
          className="rating-history-leaderboard"
          style={{
            borderRadius: 18,
            border: '1px solid rgba(236,252,245,0.12)',
            background: 'linear-gradient(180deg, rgba(11,18,29,0.96), rgba(8,13,22,0.98))',
            boxShadow: '0 18px 42px rgba(0,0,0,0.28)',
            padding: '18px 18px 14px',
          }}
        >
          <h3 style={{ margin: '0 0 12px', color: 'rgba(241,248,245,0.96)' }}>Global Leaderboard</h3>
          {leaderboardUnavailable ? (
            <p style={{ color: 'rgba(191,213,223,0.72)', margin: 0 }}>Leaderboard temporarily unavailable.</p>
          ) : leaderboard.length === 0 ? (
            <p style={{ color: 'rgba(191,213,223,0.72)', margin: 0 }}>No ranked players yet.</p>
          ) : (
            <ol style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 8 }}>
              {leaderboard.map((entry, i) => (
                <li
                  key={entry.userId}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '8px 12px',
                    borderRadius: 10,
                    background: entry.userId === userId ? 'rgba(52,211,153,0.08)' : 'transparent',
                    border: entry.userId === userId ? '1px solid rgba(52,211,153,0.18)' : '1px solid transparent',
                  }}
                >
                  <span style={{ color: 'rgba(191,213,223,0.72)', minWidth: 28, fontVariantNumeric: 'tabular-nums' }}>
                    #{i + 1}
                  </span>
                  <span style={{ flex: 1, color: 'rgba(241,248,245,0.92)', marginLeft: 8 }}>
                    {entry.username ?? entry.userId.slice(0, 8)}
                  </span>
                  <span style={{ color: 'var(--text-primary)', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                    {Math.round(entry.glicko_rating)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>

        {userId && !hidesReviewSurfaces() ? <HistoricalGameReviewPortal enabled onOpenGamesPage={onOpenGames} /> : null}

        <div className="rating-history-back" style={{ display: 'flex', justifyContent: 'flex-start' }}>
          <button className="mode-inline-btn rh-back-button" data-rh-parent-back onClick={onBack}>
            ← Back to Home
          </button>
        </div>
      </div>
    </LayoutScreen>
  );
}
