// @vitest-environment jsdom
import { render, screen, waitFor, cleanup, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GhostProfileSummary } from './api';

const summary: GhostProfileSummary = {
  ghostRating: 1000, gamesPlayed: 3, avgScore: 12, recentScores: [10, 12], paddingGames: 2, compositeLog: null, styleProfile: null,
};

vi.mock('./api', () => ({
  fetchGhostProfileSummary: vi.fn(),
  fetchGhostProfileSummaryByUsername: vi.fn(() => Promise.reject(new Error('none'))),
  fetchGhostUnlockProgress: vi.fn(),
}));
vi.mock('../friends/friendsApi', () => ({ fetchFriends: vi.fn(() => Promise.resolve({ friends: [] })) }));
vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('../ui/useDeferredAsset', () => ({ useDeferredAsset: () => null }));

import { fetchGhostProfileSummary, fetchGhostUnlockProgress } from './api';
import GhostSetupScreen from './GhostSetupScreen';

const progress = (ranked: number, daily: number | null, counted = Math.min(5, ranked + (daily ?? 0))) => ({
  counted, threshold: 5, dailyCounted: daily !== null, sources: { ranked, daily },
});

function renderScreen(fritzGamesPlayed: number | null = 0) {
  return render(<GhostSetupScreen userId="u1" fritzGamesPlayed={fritzGamesPlayed} onBack={() => {}} onStart={() => {}} />);
}

describe('GhostSetupScreen unlock progress from the server', () => {
  beforeEach(() => {
    vi.mocked(fetchGhostProfileSummary).mockResolvedValue(summary);
  });
  afterEach(() => { cleanup(); vi.clearAllMocks(); });

  it('server reports a Daily source: new copy and progress "3 of 5 games"', async () => {
    vi.mocked(fetchGhostUnlockProgress).mockResolvedValue(progress(1, 2));
    const { container } = renderScreen(1);
    await waitFor(() => expect(container.textContent).toContain('3 of 5 games'));
    const text = container.textContent ?? '';
    expect(text).toMatch(/Finish 2 more games/);
    expect(text).toMatch(/Daily Fritz sets count/i);
    expect(text).not.toMatch(/Daily Fritz[^.]*(do not|don't) count/i);
    expect(text).not.toMatch(/rated games/i);
    expect(text).toMatch(/learns from your Play vs Fritz/i);
  });

  it('server reports no Daily source (flag off): the earlier copy, exactly', async () => {
    vi.mocked(fetchGhostUnlockProgress).mockResolvedValue(progress(2, null));
    const { container } = renderScreen(2);
    await waitFor(() => expect(container.textContent).toContain('2 of 5'));
    const text = container.textContent ?? '';
    expect(text).toMatch(/Finish 3 more rated games/);
    expect(text).toMatch(/Daily Fritz[^.]*(do not|don't) count/i);
    expect(text).not.toContain('of 5 games');
    expect(text).not.toMatch(/Daily Fritz sets count/i);
  });

  it('the endpoint failing falls back to the profile count and the earlier copy', async () => {
    vi.mocked(fetchGhostUnlockProgress).mockRejectedValue(new Error('down'));
    const { container } = renderScreen(2);
    await waitFor(() => expect(container.textContent).toContain('2 of 5'));
    expect(container.textContent).toMatch(/Daily Fritz[^.]*(do not|don't) count/i);
  });

  it('five counted through Daily unlocks the ghost even though the profile count is lower', async () => {
    vi.mocked(fetchGhostUnlockProgress).mockResolvedValue(progress(0, 5));
    renderScreen(0);
    await waitFor(() => expect((screen.getByRole('button', { name: /Play Ghost/ }) as HTMLButtonElement).disabled).toBe(false));
    expect(document.body.textContent).toMatch(/learns from your Play vs Fritz/i);
  });

  it('a grandfathered marker unlocks even when the recount is low and the profile count is 0', async () => {
    vi.mocked(fetchGhostUnlockProgress).mockResolvedValue({ ...progress(0, 0, 0), unlocked: true });
    renderScreen(0);
    await waitFor(() => expect((screen.getByRole('button', { name: /Play Ghost/ }) as HTMLButtonElement).disabled).toBe(false));
  });

  it('unlocked false (flag on, under the threshold) stays locked', async () => {
    vi.mocked(fetchGhostUnlockProgress).mockResolvedValue({ ...progress(1, 1), unlocked: false });
    const { container } = renderScreen(1);
    await waitFor(() => expect(container.textContent).toContain('2 of 5 games'));
    expect((screen.getByRole('button', { name: /Play Ghost/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('while the server count is pending it says checking, never a lock or 0 of 5', async () => {
    vi.mocked(fetchGhostUnlockProgress).mockReturnValue(new Promise(() => {}));
    const { container } = renderScreen(0);
    await waitFor(() => expect(screen.getAllByText(/checking your ghost/i).length).toBeGreaterThan(0));
    expect(container.textContent).not.toMatch(/\d+ of 5/);
    expect((screen.getByRole('button', { name: /Play Ghost/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('the server count never lowers what the profile already shows', async () => {
    vi.mocked(fetchGhostUnlockProgress).mockResolvedValue(progress(2, null));
    renderScreen(6);
    await waitFor(() => expect((screen.getByRole('button', { name: /Play Ghost/ }) as HTMLButtonElement).disabled).toBe(false));
  });

  it('a request that never answers falls back after 5 s (no stuck "Checking")', async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(fetchGhostUnlockProgress).mockReturnValue(new Promise(() => {}));
      const { container } = renderScreen(2);
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(container.textContent).toMatch(/checking your ghost/i);
      // The 5 s give-up timer sets React state: flush it inside act so the assertion never races the re-render under load.
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      expect(container.textContent).not.toMatch(/checking your ghost/i);
      expect(container.textContent).toContain('2 of 5');
    } finally {
      vi.useRealTimers();
    }
  });
});

