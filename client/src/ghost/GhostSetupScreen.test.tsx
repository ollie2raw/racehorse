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

function renderScreen(fritzGamesPlayed: number | null | undefined, userId: string | null = 'u1') {
  return render(
    <GhostSetupScreen userId={userId} fritzGamesPlayed={fritzGamesPlayed as number | undefined} onBack={() => {}} onStart={() => {}} />,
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

  it('profile still loading: no progress numbers, no bar, not treated as 0 of 5', async () => {
    const { container } = renderScreen(null);
    await waitFor(() => expect(screen.getAllByText(/checking your ghost/i).length).toBeGreaterThan(0));
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/\d+ of 5/);
    expect(text).not.toMatch(/Finish \d+ more/);
    expect(container.querySelector('.ghost-progress-bar')).toBeNull();
    const play = screen.getByRole('button', { name: /Play Ghost/ }) as HTMLButtonElement;
    expect(play.disabled).toBe(true);
  });

  it('signed out: no lock card and no loading line', async () => {
    const { container } = renderScreen(undefined, null);
    await Promise.resolve();
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/checking your ghost/i);
    expect(text).not.toMatch(/unlocks after 5/i);
    expect(container.querySelector('.ghost-progress-bar')).toBeNull();
  });

  it('featured ghost row shows the name with no tier claim', () => {
    vi.mocked(fetchGhostProfileSummary).mockResolvedValue(summary);
    const { container } = renderScreen(6);
    expect(container.textContent ?? '').not.toMatch(/Master/);
  });
});
