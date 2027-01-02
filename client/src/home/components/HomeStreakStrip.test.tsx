// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HomeStreakStrip } from './HomeStreakStrip';
import type { HomeSourceState, DailySummaryBaseModel } from '../homeTypes';

// The strip reads who is signed in (a signed-out visitor has no streak to show).
let authUser: { id: string } | null = { id: 'user-a' };
vi.mock('../../auth/useAuth', () => ({
  useAuth: () => ({ user: authUser, profile: authUser ? { username: 'a' } : null, loading: false }),
}));
beforeEach(() => { authUser = { id: 'user-a' }; });

const mockSummary: HomeSourceState<DailySummaryBaseModel> = {
  status: 'ready',
  stale: false,
  error: null,
  fetchedAt: Date.now(),
  data: {
    dateKey: '2026-07-14',
    currentStreakCount: 14,
    todayComplete: true,
    weeklyCompletedCount: 2,
    week: [
      { dateKey: '2026-07-13', label: 'MON', fritzCompleted: true, puzzleCompleted: true, complete: true, isToday: false, isFuture: false },
      { dateKey: '2026-07-14', label: 'TUE', fritzCompleted: true, puzzleCompleted: true, complete: true, isToday: true, isFuture: false },
      { dateKey: '2026-07-15', label: 'WED', fritzCompleted: false, puzzleCompleted: false, complete: false, isToday: false, isFuture: false },
      { dateKey: '2026-07-16', label: 'THU', fritzCompleted: false, puzzleCompleted: false, complete: false, isToday: false, isFuture: false },
      { dateKey: '2026-07-17', label: 'FRI', fritzCompleted: false, puzzleCompleted: false, complete: false, isToday: false, isFuture: false },
      { dateKey: '2026-07-18', label: 'SAT', fritzCompleted: false, puzzleCompleted: false, complete: false, isToday: false, isFuture: true },
      { dateKey: '2026-07-19', label: 'SUN', fritzCompleted: false, puzzleCompleted: false, complete: false, isToday: false, isFuture: true },
    ],
  },
};

describe('HomeStreakStrip', () => {
  it('renders the streak count and goal info', () => {
    render(<HomeStreakStrip summary={mockSummary} />);
    expect(screen.getByText('14')).toHaveClass('streak-count');
    expect(screen.getByText('Day streak')).toBeInTheDocument();
    expect(screen.getByText('Nice — today is complete.')).toBeInTheDocument();
    expect(screen.getByText('Weekly goal')).toBeInTheDocument();
    expect(screen.getByText('2 / 7')).toBeInTheDocument();
    expect(document.querySelectorAll('.goal-track .is-done')).toHaveLength(2);
  });

  it('renders loading skeleton when loading', () => {
    render(<HomeStreakStrip summary={null} loading />);
    expect(screen.getByRole('region', { name: 'Loading daily summary streak info' })).toHaveAttribute('aria-busy', 'true');
  });

  it('renders encouragement subtitle when today is not complete', () => {
    const incompleteSummary: HomeSourceState<DailySummaryBaseModel> = {
      ...mockSummary,
      data: {
        ...mockSummary.data!,
        todayComplete: false,
      },
    };
    render(<HomeStreakStrip summary={incompleteSummary} />);
    expect(screen.getByText('Play a daily to keep it going.')).toBeInTheDocument();
  });

  it('shows a played-but-not-counted day as a third, hollow state with an accessible name', () => {
    const week = mockSummary.data!.week.map((d) => (d.label === 'MON' ? { ...d, fritzCompleted: true, puzzleCompleted: false, complete: false } : d));
    const { container } = render(<HomeStreakStrip summary={{ ...mockSummary, data: { ...mockSummary.data!, week } }} />);
    expect(screen.getByText('MON: played, not counted toward your streak')).toBeInTheDocument();
    expect(container.querySelectorAll('.day-dot-played')).toHaveLength(1);
    // Counted days stay lit, untouched days stay empty.
    expect(container.querySelectorAll('.day-dot-done').length).toBeGreaterThan(0);
  });

  it('says each day state in words, not only by colour', () => {
    const week = mockSummary.data!.week.map((d) => (d.label === 'WED' ? { ...d, isToday: true } : { ...d, isToday: false }));
    const { container } = render(<HomeStreakStrip summary={{ ...mockSummary, data: { ...mockSummary.data!, week, todayComplete: false } }} />);
    expect([...container.querySelectorAll('.streak-day .sr-only')].map((e) => e.textContent)).toEqual(
      ['MON: counted', 'TUE: counted', 'WED: today, still open', 'THU: missed', 'FRI: missed', 'SAT: to come', 'SUN: to come'],
    );
  });

  it('keeps the seven-day banner visible when the summary has no week rows', () => {
    render(<HomeStreakStrip summary={{ ...mockSummary, data: { ...mockSummary.data!, week: [], currentStreakCount: 0, todayComplete: false } }} />);
    expect(screen.getByText('Start your streak')).toBeInTheDocument();
    expect(screen.getAllByText(/^(MON|TUE|WED|THU|FRI|SAT|SUN): to come$/)).toHaveLength(7);
  });
  describe('when the daily summary could not be loaded', () => {
    const failed: HomeSourceState<DailySummaryBaseModel> = {
      data: null,
      status: 'error',
      stale: false,
      error: 'Request failed (500)',
      fetchedAt: null,
    };

    it('does not tell the player to start a streak or claim a zero week', () => {
      render(<HomeStreakStrip summary={failed} />);
      expect(screen.queryByText(/start your streak/i)).toBeNull();
      expect(screen.queryByText(/\/ 7$/)).toBeNull();
      expect(screen.queryByText('Play Fritz or Puzzle Rush today.')).toBeNull();
    });

    it('says plainly that the streak is unavailable', () => {
      const { container } = render(<HomeStreakStrip summary={failed} />);
      expect(container.textContent ?? '').toMatch(/unavailable|couldn.?t (load|be loaded)|can.?t (load|be loaded)|try again/i);
    });

    it('renders nothing for a signed-out visitor (the header is the one sign-in ask)', () => {
      authUser = null;
      const { container } = render(<HomeStreakStrip summary={{ ...mockSummary, data: { ...mockSummary.data!, week: [], currentStreakCount: 0, weeklyCompletedCount: 0, todayComplete: false } }} />);
      expect(container.querySelector('.streak-strip')).toBeNull();
      expect(container.textContent ?? '').toBe('');
    });

    it('also renders nothing for a signed-out visitor while the sources are still loading', () => {
      authUser = null;
      const { container } = render(<HomeStreakStrip summary={null} loading />);
      expect(container.textContent ?? '').toBe('');
      expect(container.querySelector('.streak-strip')).toBeNull();
    });

    it('still renders the real streak when the summary loaded', () => {
      render(<HomeStreakStrip summary={mockSummary} />);
      expect(screen.getByText('14')).toHaveClass('streak-count');
    });
  });
});
