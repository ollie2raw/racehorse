// @vitest-environment jsdom
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GhostProfileSummary } from './api';

const summary: GhostProfileSummary = {
  ghostRating: 1000,
  gamesPlayed: 3,
  avgScore: 12,
  recentScores: [10, 12],
  paddingGames: 2,
  compositeLog: null,
  styleProfile: null,
};

vi.mock('./api', () => ({
  fetchGhostProfileSummary: vi.fn(),
  fetchGhostProfileSummaryByUsername: vi.fn(() => Promise.reject(new Error('none'))),
}));
vi.mock('../friends/friendsApi', () => ({ fetchFriends: vi.fn(() => Promise.resolve({ friends: [] })) }));
vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('../ui/useDeferredAsset', () => ({ useDeferredAsset: () => null }));

import { fetchGhostProfileSummary } from './api';
import GhostSetupScreen from './GhostSetupScreen';

const DIAGNOSTIC_WORDS = /diagnostics|training counter|style\s+snapshots|move memory|padding games|average turn|rebuilt|unavailable/i;

function renderScreen(fritzGamesPlayed: number) {
  return render(
    <GhostSetupScreen userId="u1" fritzGamesPlayed={fritzGamesPlayed} onBack={() => {}} onStart={() => {}} />,
  );
}

describe('GhostSetupScreen copy', () => {
  beforeEach(() => {
    vi.mocked(fetchGhostProfileSummary).mockResolvedValue(summary);
  });
  afterEach(cleanup);

  it('locked: says exactly which games count and shows progress as n of 5', async () => {
    const { container } = renderScreen(2);
    await waitFor(() => expect(screen.getAllByText(/unlocks after 5 rated games/i).length).toBeGreaterThan(0));
    const text = container.textContent ?? '';
    expect(text).toMatch(/Finish 3 more rated games/);
    expect(text).toMatch(/Play vs Fritz/);
    expect(text).toMatch(/ranked online/i);
    expect(text).toMatch(/Daily Fritz[^.]*(do not|don't) count/i);
    expect(text).toContain('2 of 5');
    expect(text).not.toContain('2/5');
  });

  it('shows no diagnostics-style text, even to a screen reader', async () => {
    const { container } = renderScreen(2);
    await waitFor(() => expect(screen.getAllByText(/unlocks after 5 rated games/i).length).toBeGreaterThan(0));
    expect(container.textContent ?? '').not.toMatch(DIAGNOSTIC_WORDS);
  });

  it('unlocked: no diagnostics and Play Ghost is enabled', async () => {
    const { container } = renderScreen(6);
    await waitFor(() => expect(screen.getByText(/Opponent: Your Ghost/)).toBeTruthy());
    expect(container.textContent ?? '').not.toMatch(DIAGNOSTIC_WORDS);
    const play = screen.getByRole('button', { name: /Play Ghost/ }) as HTMLButtonElement;
    expect(play.disabled).toBe(false);
  });

  it('a failed load uses plain words, not "unavailable"', async () => {
    vi.mocked(fetchGhostProfileSummary).mockRejectedValue(new Error('boom'));
    const { container } = renderScreen(6);
    await waitFor(() => expect(screen.getByText(/could not load this ghost/i)).toBeTruthy());
    expect(container.textContent ?? '').not.toMatch(/unavailable/i);
  });
});
