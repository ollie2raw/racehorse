// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, act } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MatchFoundOverlay } from './MatchFoundOverlay';
import type { MatchFoundPayload } from './types';

const { fetchRankingProfile, fetchUserStatsByUserId } = vi.hoisted(() => ({
  fetchRankingProfile: vi.fn(),
  fetchUserStatsByUserId: vi.fn(),
}));

vi.mock('../stats/statsApi', () => ({ fetchRankingProfile, fetchUserStatsByUserId }));

const payload: MatchFoundPayload = {
  roomCode: 'ROOM1',
  opponent: { userId: 'opp-1', username: 'alex', rating: 1180, isSim: false },
  yourRating: 1240,
  countdownMs: 5000,
};

const props = { payload, onComplete: vi.fn(), yourUsername: 'maya', yourUserId: 'you-1' };

describe('MatchFoundOverlay — record accessible name (S2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('never labels a record line "Record placeholder"', async () => {
    fetchRankingProfile.mockResolvedValue({ data: null });
    fetchUserStatsByUserId.mockResolvedValue({ data: null });
    render(<MatchFoundOverlay {...props} />);

    await waitFor(() => expect(fetchUserStatsByUserId).toHaveBeenCalled());
    expect(screen.queryByLabelText('Record placeholder')).toBeNull();
  });

  it('labels the unknown record as not available', async () => {
    fetchRankingProfile.mockResolvedValue({ data: null });
    fetchUserStatsByUserId.mockResolvedValue({ data: null });
    render(<MatchFoundOverlay {...props} />);

    const unknowns = await screen.findAllByLabelText('Win–loss–draw record: not available');
    expect(unknowns).toHaveLength(2); // both seats
    expect(unknowns[0].textContent).toBe('— · — · —');
  });

  it('spells out a loaded record in the accessible name', async () => {
    fetchRankingProfile.mockImplementation((id: string) =>
      Promise.resolve({ data: { currentWinStreak: id === 'you-1' ? 3 : 0 } }),
    );
    fetchUserStatsByUserId.mockImplementation((id: string) =>
      Promise.resolve({ data: id === 'you-1' ? { wins: 12, losses: 5 } : { wins: 4, losses: 9 } }),
    );
    render(<MatchFoundOverlay {...props} />);

    const you = await screen.findByLabelText('Win–loss–draw record: 12 wins, 5 losses, 0 draws');
    expect(you.textContent).toBe('12 · 5 · 0');
    expect(
      await screen.findByLabelText('Win–loss–draw record: 4 wins, 9 losses, 0 draws'),
    ).toBeTruthy();
  });
});

describe('MatchFoundOverlay — head-to-head panel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchRankingProfile.mockResolvedValue({ data: null });
    fetchUserStatsByUserId.mockResolvedValue({ data: null });
  });

  it('is hidden when there is no head-to-head data (no dashes, no coming-soon copy)', async () => {
    render(<MatchFoundOverlay {...props} />);
    await waitFor(() => expect(fetchUserStatsByUserId).toHaveBeenCalled());
    expect(screen.queryByLabelText('Head to head')).toBeNull();
    expect(screen.queryByText('Head-to-head')).toBeNull();
    expect(screen.queryByText(/coming soon/i)).toBeNull();
    // The real per-seat records still render.
    expect(await screen.findAllByLabelText('Win–loss–draw record: not available')).toHaveLength(2);
  });

  it('is hidden when prior games total zero', async () => {
    render(<MatchFoundOverlay {...props} headToHead={{ you: 0, draws: 0, opp: 0 }} />);
    await waitFor(() => expect(fetchUserStatsByUserId).toHaveBeenCalled());
    expect(screen.queryByLabelText('Head to head')).toBeNull();
  });

  it('shows real prior results when there are some', async () => {
    render(<MatchFoundOverlay {...props} headToHead={{ you: 3, draws: 1, opp: 2 }} />);
    const panel = await screen.findByLabelText('Head to head');
    expect(panel.textContent).toContain('3·1·2');
  });
});

describe('MatchFoundOverlay — join failure state', () => {
  it('offers Try again / Back to queue and does not auto-dismiss', () => {
    vi.useFakeTimers();
    fetchRankingProfile.mockResolvedValue({ data: null });
    fetchUserStatsByUserId.mockResolvedValue({ data: null });
    const onComplete = vi.fn();
    const onRetryJoin = vi.fn();
    const onBackToQueue = vi.fn();
    render(
      <MatchFoundOverlay {...props} payload={{ ...payload, joinFailed: true }} onComplete={onComplete} onRetryJoin={onRetryJoin} onBackToQueue={onBackToQueue} />,
    );
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(onComplete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to queue' }));
    expect(onRetryJoin).toHaveBeenCalledTimes(1);
    expect(onBackToQueue).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('shows the offline note and keeps Back to queue working with no socket', () => {
    fetchRankingProfile.mockResolvedValue({ data: null });
    fetchUserStatsByUserId.mockResolvedValue({ data: null });
    const onBackToQueue = vi.fn();
    render(
      <MatchFoundOverlay {...props} payload={{ ...payload, joinFailed: true, joinNote: "You're offline." }} onComplete={vi.fn()} onBackToQueue={onBackToQueue} />,
    );
    expect(screen.getByText("You're offline.")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to queue' }));
    expect(onBackToQueue).toHaveBeenCalledTimes(1);
  });
});
