import { useAuth } from '../../auth/useAuth';
import { Button } from '../../components/primitives';
import type { HomeSourceState, DailySummaryBaseModel } from '../homeTypes';
import './HomeStreakStrip.css';

export type HomeStreakStripProps = {
  summary: HomeSourceState<DailySummaryBaseModel> | null;
  loading?: boolean;
  /** Re-requests the daily sources; offered only when the streak could not be loaded (not when signed out). */
  onRetry?: () => void;
};

const Flame = () => (
  <svg className="streak-flame-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12.6 1.5c.5 3.3-1 5-2.700 7.100-.5-.9-.7-1.700-.7-2.700C6.600 8.200 4.500 11.200 4.500 14.600c0 4.500 3.400 7.900 7.500 7.900s7.500-3.400 7.500-7.900c0-5.300-3.600-9.600-6.900-13.100z" />
    <path className="streak-flame-core" d="M12.200 11c.2 2-2.900 3.300-2.900 6.300 0 1.800 1.200 3.200 2.800 3.200s2.800-1.300 2.800-3.100c0-2.500-1.500-4.300-2.700-6.400z" />
  </svg>
);

export function HomeStreakStrip({ summary, loading = false, onRetry }: HomeStreakStripProps) {
  const { user, loading: authLoading } = useAuth();
  const signedOut = !user;
  // The header owns the one Sign In ask: a signed-out visitor sees no streak strip at all.
  if (signedOut && !authLoading) return null;
  const isLoading = loading || authLoading || !summary || summary.status === 'loading';

  if (isLoading) {
    return (
      <section
        className="streak-strip streak-strip--loading"
        aria-busy="true"
        aria-label="Loading daily summary streak info"
      >
        <div className="streak-identity">
          <div className="streak-flame-wrap skeleton-pulse" />
          <div className="streak-copy-skeleton">
            <div className="skeleton-line skeleton-line--title" />
            <div className="skeleton-line skeleton-line--sub" />
          </div>
        </div>
        <div className="streak-days">
          {[...Array(7)].map((_, i) => (
            <div key={i} className="streak-day">
              <div className="skeleton-line skeleton-line--day-label" />
              <div className="day-dot skeleton-pulse" />
            </div>
          ))}
        </div>
        <div className="streak-goal">
          <div className="skeleton-line skeleton-line--goal-label" />
          <div className="goal-track skeleton-pulse" />
        </div>
      </section>
    );
  }

  const data = summary.data;

  // Never show a fabricated "0 / 7 Days" or an empty week where we hold no real data: a
  // player with a long streak must not read a failed request as a reset.
  const dataUnusable =
    data === null || data.historyUnavailable === true || summary.status === 'unavailable';
  if (dataUnusable) {
    const title = 'Streak unavailable right now';
    const sub = 'We could not load your daily progress. It will show here when we can.';
    return (
      <section
        className="streak-strip streak-strip--note"
        aria-label="Daily streak status"
        data-streak-state="unavailable"
      >
        <div className="streak-identity">
          <div className="streak-flame-wrap">
            <Flame />
          </div>
          <div>
            <div className="streak-label">{title}</div>
            <div className="streak-sub">{sub}</div>
          </div>
        </div>
        {onRetry && (
          <Button variant="ghost" size="sm" type="button" onClick={onRetry} className="streak-retry" style={{ minHeight: 44, marginLeft: 'auto' }}>
            Retry
          </Button>
        )}
      </section>
    );
  }

  const currentStreak = data?.currentStreakCount ?? 0;
  const todayComplete = data?.todayComplete ?? false;
  const weeklyCompletedCount = data?.weeklyCompletedCount ?? 0;
  const weeklyGoalComplete = weeklyCompletedCount >= 7;
  const subtitle = weeklyGoalComplete
    ? 'Weekly goal complete.'
    : todayComplete
      ? 'Nice — today is complete.'
      : currentStreak > 0
        ? 'Play a daily to keep it going.'
        : 'Play Fritz or Puzzle Rush today.';
  const weekDays = data?.week?.length
    ? data.week
    : ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map((label, index) => ({
        dateKey: `placeholder-${index}`,
        label,
        fritzCompleted: false,
        puzzleCompleted: false,
        complete: false,
        isToday: false,
        isFuture: true,
      }));

  return (
    <section className="streak-strip" aria-label="Daily streak status">
      <div className="streak-identity">
        <div className={`streak-flame-wrap${currentStreak > 0 ? ' is-lit' : ''}`}>
          <Flame />
        </div>
        {currentStreak > 0 && <strong className="streak-count">{currentStreak}</strong>}
        <div>
          <div className="streak-label">{currentStreak > 0 ? 'Day streak' : 'Start your streak'}</div>
          <div className="streak-sub">{subtitle}</div>
        </div>
      </div>

      <div className="streak-days">
        {weekDays.map((day) => {
          // `complete` = counted toward the streak; fritzCompleted/puzzleCompleted = played. Played but not counted
          // (e.g. an unranked Fritz day) is a hollow dot, distinct from lit (counted) and empty (missed).
          const playedNotCounted = !day.complete && (day.fritzCompleted || day.puzzleCompleted);
          let dotClass = day.isFuture ? 'day-dot-future' : 'day-dot-missed';
          let state = day.isFuture ? 'to come' : 'missed';
          if (day.complete) {
            dotClass = 'day-dot-done';
            state = 'counted';
          } else if (playedNotCounted) {
            dotClass = 'day-dot-played';
            state = 'played, not counted toward your streak';
          } else if (day.isToday) {
            dotClass = 'day-dot-today';
            state = 'still open';
          }

          return (
            <div key={day.dateKey} className={`streak-day${day.isToday ? ' is-today' : ''}`}>
              <span className="day-label" aria-hidden>{day.label[0]}{day.label[1].toLowerCase()}</span>
              <span className="sr-only">{day.label}: {day.isToday && 'today, '}{state}</span>
              <div className={`day-dot ${dotClass}`} />
            </div>
          );
        })}
      </div>

      <div className="streak-goal">
        <span className="goal-label">Weekly goal</span>
        <span className="goal-value">{weeklyCompletedCount} / 7</span>
        <div className="goal-track" aria-hidden>
          {weekDays.map((day, i) => <i key={day.dateKey} className={i < weeklyCompletedCount ? 'is-done' : undefined} />)}
        </div>
      </div>
    </section>
  );
}
