// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiGet } from '../api/client';
import type { DailyFritzTodayResponse } from './api';
import { DailyFritzHubView } from './DailyFritzHubView';
import { buildDailyFritzHubViewModel } from './dailyFritzHubViewModel';

vi.mock('../components', () => ({ GlobalNav: () => null, BoneyardStackIcon: () => null }));
vi.mock('../api/client', () => ({
  apiGet: vi.fn(async () => ({
    data: { run_date: '2026-12-22', sets_finished: 128, scored_sets: 120, beat_fritz_percent: 61, skunks: 9 },
    error: null,
    status: 200,
  })),
}));

const TODAY = {
  ok: true, run_date: '2026-07-05', fritz_tier: 'elite', deal_size: 7, winning_score: 60, attempt_status: 'none',
  next_action: 'play_hand', current_game_number: null, streak: 2, result: null, set_result: null, rank: null, leaderboard_preview: [],
} as DailyFritzTodayResponse;

afterEach(cleanup);

describe('Daily Fritz hub', () => {
  it('shows no public totals line and does not fetch totals', async () => {
    render(
      <DailyFritzHubView
        hub={buildDailyFritzHubViewModel(TODAY, null, 0, false, true)}
        heroSrc={null}
        hubError={null}
        startActionPending={false}
        onBack={vi.fn()}
        onOpenAuth={vi.fn()}
        onSetAction={vi.fn()}
        onOpenLeaderboard={vi.fn()}
      />,
    );
    await new Promise((r) => setTimeout(r, 20));
    await waitFor(() => expect(screen.queryByText(/sets finished/i)).toBeNull());
    expect(screen.queryByRole('group', { name: 'Today in Daily Fritz' })).toBeNull();
    expect(vi.mocked(apiGet)).not.toHaveBeenCalledWith('/api/daily-fritz/today-totals', expect.anything());
  });
});
