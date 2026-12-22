// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DailyFritzPerformanceSection } from '../stats/components/DailyFritzPerformanceSection';
import { applyDailyFritzHistory, applyDailyFritzToday, createEmptyPlayerIdentityModel } from './playerIdentityNormalization';

const entry = (over: Record<string, unknown>) => ({
  challenge_date: '2026-12-21',
  player_score: 40,
  fritz_score: 60,
  won: false,
  completed_at: '2026-12-21T10:00:00Z',
  verification_status: 'verified',
  ...over,
});

describe('Daily Fritz record on the Stats page', () => {
  it('starts empty, then shows a completed set (a loss counts as played) without a reload', () => {
    const empty = createEmptyPlayerIdentityModel(1);
    const { rerender } = render(<DailyFritzPerformanceSection dailyFritz={empty.dailyFritz} />);
    expect(screen.getByText(/play today's set to start a record/i)).toBeTruthy();

    const after = applyDailyFritzHistory(empty, [entry({})] as never);
    expect(after.dailyFritz).toMatchObject({ completions: 1, wins: 0 });
    rerender(<DailyFritzPerformanceSection dailyFritz={after.dailyFritz} />);
    expect(screen.queryByText(/play today's set to start a record/i)).toBeNull();
    expect(screen.getByText('sets completed (last 10)')).toBeTruthy();
  });

  it('counts wins and best margin, ignoring unfinished or rejected sets', () => {
    const model = applyDailyFritzHistory(createEmptyPlayerIdentityModel(1), [
      entry({ won: true, player_score: 70, fritz_score: 50 }),
      entry({ won: true, player_score: 90, fritz_score: 40 }),
      entry({ completed_at: null, verification_status: 'in_progress' }),
      entry({ verification_status: 'rejected', won: true, player_score: 99, fritz_score: 0 }),
    ] as never);
    expect(model.dailyFritz).toMatchObject({ completions: 2, wins: 2, bestMargin: 50 });
  });

  it('a completed set that was lost still gives a best margin, and today\'s placement gives the best finish (not a dash)', () => {
    let model = applyDailyFritzHistory(createEmptyPlayerIdentityModel(1), [entry({ won: false, player_score: 40, fritz_score: 60 })] as never);
    expect(model.dailyFritz.bestMargin).toBe(-20);
    model = applyDailyFritzToday(model, { rank: 4 });
    expect(model.dailyFritz.bestFinish).toBe('#4');
    render(<DailyFritzPerformanceSection dailyFritz={model.dailyFritz} />);
    expect(screen.getByText('#4')).toBeTruthy();
    expect(screen.getByText('\u221220')).toBeTruthy();
    expect(screen.getByText("today's finish")).toBeTruthy();
  });

  it('keeps an earlier best finish when today has no placement, and takes the better of two', () => {
    const base = applyDailyFritzToday(createEmptyPlayerIdentityModel(1), { rank: 6 });
    expect(applyDailyFritzToday(base, { rank: null }).dailyFritz.bestFinish).toBe('#6');
    expect(applyDailyFritzToday(base, { rank: 2 }).dailyFritz.bestFinish).toBe('#2');
    expect(applyDailyFritzToday(base, { rank: 9 }).dailyFritz.bestFinish).toBe('#6');
  });
});
