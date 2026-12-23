// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiGet } from '../api/client';
import { DailyFritzTodayTotals, describeDailyFritzTodayTotals, type DailyFritzTodayTotalsData } from './DailyFritzTodayTotals';

vi.mock('../api/client', () => ({ apiGet: vi.fn() }));
const api = vi.mocked(apiGet);
const ok = (data: unknown) => api.mockResolvedValue({ data, error: null, status: 200 } as never);
const base: DailyFritzTodayTotalsData = { run_date: '2026-12-22', sets_finished: 128, scored_sets: 120, beat_fritz_percent: 61, skunks: 9 };

afterEach(() => { cleanup(); api.mockReset(); });

describe('describeDailyFritzTodayTotals', () => {
  it('shows sets, percent and skunks', () => {
    expect(describeDailyFritzTodayTotals(base)).toBe('Today: 128 sets finished · 61% beat Fritz · 9 skunks');
  });
  it('hides the percent when the server sends none', () => {
    expect(describeDailyFritzTodayTotals({ ...base, sets_finished: 9, scored_sets: 9, beat_fritz_percent: null })).toBe('Today: 9 sets finished · 9 skunks');
  });
  it('uses singular forms', () => {
    expect(describeDailyFritzTodayTotals({ ...base, sets_finished: 1, scored_sets: 1, beat_fritz_percent: null, skunks: 1 })).toBe('Today: 1 set finished · 1 skunk');
  });
  it('shows the quiet empty state for zero', () => {
    expect(describeDailyFritzTodayTotals({ ...base, sets_finished: 0, scored_sets: 0, beat_fritz_percent: null, skunks: 0 })).toBe('No sets finished yet today');
  });
  it('rejects malformed data', () => {
    expect(describeDailyFritzTodayTotals({ sets_finished: -1 } as never)).toBeNull();
    expect(describeDailyFritzTodayTotals(null as never)).toBeNull();
  });
});

describe('<DailyFritzTodayTotals>', () => {
  it('fetches once on mount and renders the line with a label for assistive tech', async () => {
    ok(base);
    render(<DailyFritzTodayTotals />);
    const line = await screen.findByText('Today: 128 sets finished · 61% beat Fritz · 9 skunks');
    expect(line.closest('[aria-label]')?.getAttribute('aria-label')).toBe('Today in Daily Fritz');
    expect(api).toHaveBeenCalledTimes(1);
    expect(api.mock.calls[0]).toEqual(['/api/daily-fritz/today-totals', { auth: false }]);
  });
  it('renders the empty state', async () => {
    ok({ ...base, sets_finished: 0, scored_sets: 0, beat_fritz_percent: null, skunks: 0 });
    render(<DailyFritzTodayTotals />);
    expect(await screen.findByText('No sets finished yet today')).toBeTruthy();
  });
  it('shows no percent below the threshold', async () => {
    ok({ ...base, sets_finished: 9, scored_sets: 9, beat_fritz_percent: null });
    render(<DailyFritzTodayTotals />);
    const el = await screen.findByText(/9 sets finished/);
    expect(el.textContent).not.toMatch(/%/);
  });
  it('shows nothing, and no error, when the fetch fails', async () => {
    api.mockResolvedValue({ data: null, error: 'Not found', status: 404 } as never);
    const { container } = render(<DailyFritzTodayTotals />);
    await waitFor(() => expect(api).toHaveBeenCalled());
    await Promise.resolve();
    expect(container.textContent).toBe('');
    expect(screen.queryByText(/Today|sets/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('shows nothing when the request itself throws', async () => {
    api.mockRejectedValue(new Error('network'));
    const { container } = render(<DailyFritzTodayTotals />);
    await waitFor(() => expect(api).toHaveBeenCalled());
    await Promise.resolve();
    expect(container.textContent).toBe('');
  });
  it('shows nothing for a malformed answer', async () => {
    ok({ ok: true });
    const { container } = render(<DailyFritzTodayTotals />);
    await waitFor(() => undefined);
    await Promise.resolve(); await Promise.resolve();
    expect(container.textContent).toBe('');
    expect(screen.queryByText(/Today|sets/)).toBeNull();
  });
});
