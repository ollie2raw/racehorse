import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../supabaseUtils', () => ({ supabaseFetch: vi.fn() }));

import { supabaseFetch } from '../../supabaseUtils';
import { getDailyFritzStreak } from './dailyFritzStore';

const TODAY = '2026-09-02';
const done = (run_date: string) => ({ run_date, status: 'completed', verification_status: 'verified', unverified_hands: null });
const rejected = (run_date: string) => ({ run_date, status: 'completed', verification_status: 'rejected', unverified_hands: null });
const dayKey = (offset: number) => {
  const d = new Date(Date.UTC(2026, 8, 2) - offset * 86400000);
  return d.toISOString().slice(0, 10);
};

describe('getDailyFritzStreak adversarial edges (Track E)', () => {
  beforeEach(() => vi.mocked(supabaseFetch).mockReset());
  afterEach(() => vi.mocked(supabaseFetch).mockReset());

  it('today completed but yesterday rejected: streak is 1 (today only)', async () => {
    vi.mocked(supabaseFetch).mockResolvedValue([done(TODAY), rejected(dayKey(1)), done(dayKey(2))]);
    expect(await getDailyFritzStreak('u', TODAY)).toBe(1);
  });

  it('today rejected, yesterday + prior completed: anchors on yesterday (rejected today does not count as completed)', async () => {
    vi.mocked(supabaseFetch).mockResolvedValue([rejected(TODAY), done(dayKey(1)), done(dayKey(2))]);
    expect(await getDailyFritzStreak('u', TODAY)).toBe(2);
  });

  it('today has only an in-progress/started row: ignored, anchors on yesterday', async () => {
    vi.mocked(supabaseFetch).mockResolvedValue([
      { run_date: TODAY, status: 'started', verification_status: 'in_progress', unverified_hands: null },
      done(dayKey(1)),
      done(dayKey(2)),
    ]);
    expect(await getDailyFritzStreak('u', TODAY)).toBe(2);
  });

  it('today incomplete, only an old completion (3 days ago): 0', async () => {
    vi.mocked(supabaseFetch).mockResolvedValue([done(dayKey(3))]);
    expect(await getDailyFritzStreak('u', TODAY)).toBe(0);
  });

  it('duplicate rows for the same day count once', async () => {
    vi.mocked(supabaseFetch).mockResolvedValue([done(TODAY), done(TODAY), done(dayKey(1))]);
    expect(await getDailyFritzStreak('u', TODAY)).toBe(2);
  });

  it('reads a date window (not a 90-row limit), and a 90-day run yields 90', async () => {
    const rows = Array.from({ length: 90 }, (_, i) => done(dayKey(i)));
    vi.mocked(supabaseFetch).mockResolvedValue(rows);
    expect(await getDailyFritzStreak('u', TODAY)).toBe(90);
    const path = String(vi.mocked(supabaseFetch).mock.calls[0][0]);
    expect(path).not.toContain('limit=90');
    // 366-day lookback, today included: 2026-09-02 minus 365 days.
    expect(path).toContain('run_date=gte.2025-09-02');
  });

  it('intended change: a 100-day streak (today open) is no longer capped at 90', async () => {
    const rows = Array.from({ length: 100 }, (_, i) => done(dayKey(i + 1)));
    vi.mocked(supabaseFetch).mockResolvedValue(rows);
    expect(await getDailyFritzStreak('u', TODAY)).toBe(100);
  });
});
