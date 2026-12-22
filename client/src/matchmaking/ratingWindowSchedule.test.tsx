// @vitest-environment jsdom
/**
 * The search-window labels shown while queued must be the windows the server really applies
 * (server/src/matchmaking/pairing.ts `ratingWindowMsAt`). The screen once showed a different, invented schedule.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Socket } from 'socket.io-client';
import { matchmakingSocketScopeRef } from './matchmakingSocketScope';
import { SEARCH_BAND_SCHEDULE, searchBandIndex } from './ratingWindowSchedule';

vi.mock('../components', () => ({ GlobalNav: () => <nav data-testid="nav" /> }));
vi.mock('../ui/useSyncNow', () => ({ useSyncNow: () => Date.now() }));
vi.mock('../utils/sound', () => ({ playMatchFoundSound: vi.fn() }));

const { default: MatchmakingScreen } = await import('./MatchmakingScreen');

// The server's schedule, copied as a fixture (the client cannot import server source: it would drag Node types into the client typecheck).
// server/src/matchmaking/ratingWindowSchedule.fixture.test.ts pins the SAME table against the real `ratingWindowMsAt`: change all three together.
const SERVER_WINDOWS: ReadonlyArray<readonly [number, string]> = [
  [0, '±150'], [14_999, '±150'], [15_000, '±300'], [29_999, '±300'], [30_000, '±500'], [59_999, '±500'], [60_000, 'Any'], [600_000, 'Any'],
];

describe('search window schedule', () => {
  it('matches the server schedule at every boundary', () => {
    for (const [ms, range] of SERVER_WINDOWS) {
      expect(SEARCH_BAND_SCHEDULE[searchBandIndex(ms)].range).toBe(range);
    }
  });
});

describe('MatchmakingScreen: searching window copy', () => {
  beforeEach(() => {
    matchmakingSocketScopeRef.current.matchmaking = null;
  });

  it('lists the real windows, with no invented numbers', () => {
    const socket = { connected: true, emit: vi.fn() } as unknown as Socket;
    render(
      <MatchmakingScreen socket={socket} identity={{ userId: 'u1', username: 'me' }} isConnected
        onBackHome={vi.fn()} onOpenPrivateMatch={vi.fn()} onAutoJoinRoom={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Find Match/i }));
    act(() => {});
    const track = screen.getByRole('list', { name: /search window/i });
    expect(track.textContent).toContain('±150');
    expect(track.textContent).toContain('±500');
    expect(track.textContent).not.toContain('±100');
    expect(screen.getByText(/widens the longer you wait/i)).toBeTruthy();
  });
});
