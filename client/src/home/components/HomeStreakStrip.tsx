import { Check } from 'lucide-react';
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
          <div className="goal-text">
            <div className="skeleton-line skeleton-line--goal-label" />
            <div className="skeleton-line skeleton-line--goal-val" />
          </div>
          <div className="streak-ring skeleton-pulse" />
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
            <img src="/daystreak.webp" alt="" className="streak-flame-icon" />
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
        ? 'Play Fritz or Puzzle Rush today to keep it going.'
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
  const ringCount = Math.min(7, Math.max(0, weeklyCompletedCount));

  return (
    <section className="streak-strip" aria-label="Daily streak status">
      <div className="streak-identity">
        <div className={`streak-flame-wrap${currentStreak > 0 ? ' is-lit' : ''}`}>
          <img src="/daystreak.webp" alt="" className="streak-flame-icon" />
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
          let dotClass = 'day-dot-future';
          if (day.complete) {
            dotClass = 'day-dot-done';
          } else if (playedNotCounted) {
            dotClass = 'day-dot-played';
          } else if (day.isToday) {
            dotClass = 'day-dot-today';
          }

          return (
            <div key={day.dateKey} className={`streak-day${day.isToday ? ' is-today' : ''}`}>
              <span className="day-label">{day.label}</span>
              <div
                className={`day-dot ${dotClass}`}
                {...(playedNotCounted ? { role: 'img', 'aria-label': `${day.label}: Played, not counted toward your streak` } : {})}
              >
                {day.complete && (
                  <Check className="day-check-icon" strokeWidth={4} />
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="streak-goal">
        <div className="streak-ring">
          <svg viewBox="0 0 36 36" aria-hidden>
            <circle cx="18" cy="18" r="15" pathLength={7} strokeDasharray=".8 .2" />
            <circle className="streak-ring__done" cx="18" cy="18" r="15" pathLength={7} strokeDasharray={`${'.8 .2 '.repeat(ringCount)}0 9`} />
          </svg>
          <strong>{weeklyCompletedCount}</strong>
        </div>
        <div className="goal-text">
          <span className="goal-label">Weekly goal</span>
          <span className="goal-value">of 7 days</span>
        </div>
      </div>
    </section>
  );
}
