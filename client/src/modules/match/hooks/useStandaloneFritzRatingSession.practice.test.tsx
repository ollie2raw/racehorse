// @vitest-environment jsdom
/**
 * The only client call that registers a Fritz game with the server for rating is `startLocalBotMatch` inside useStandaloneFritzRatingSession.
 * Control experiment for the unrated Quick Match practice game: the same hook, same arguments, once with a signed-in user (a rated game: it registers) and once with
 * NO user (the practice launch hands the bot screen no user, exactly like a guest: it never registers). docs/quick-match-fritz-backfill-design.md section 7.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BotMatchState } from '../runtime/botEngine.ts';

const { startLocalBotMatch, abandonLocalBotMatch } = vi.hoisted(() => ({
  startLocalBotMatch: vi.fn(async (_body: Record<string, unknown>, _accessToken?: string | null) => ({ matchId: 'm1', seed: 'seed-1' })),
  abandonLocalBotMatch: vi.fn(async () => undefined),
}));
vi.mock('../api/botMatchApi.ts', () => ({ startLocalBotMatch, abandonLocalBotMatch }));
vi.mock('../../../lib/supabase', () => ({ supabase: null }));

const { useStandaloneFritzRatingSession } = await import('./useStandaloneFritzRatingSession.ts');

function args(userId: string | null, enabled: boolean) {
  const match = { handOpen: false, gameOver: false, handNumber: 0, matchStarter: 'you', players: { you: { score: 0 }, bot: { score: 0 } } } as unknown as BotMatchState;
  return {
    enabled, userId, preGameDrawActive: false, matchGameOver: false, isGuidedMode: false, isAuthoringMode: false,
    fritzTier: 'master', winningScore: 60, dealSize: 7 as const, activeLocalMatchId: 'local-1',
    accessTokenRef: { current: null }, localPendingRegisteredRef: { current: false }, localPendingResolvedRef: { current: false },
    matchRef: { current: match }, setMatch: vi.fn(), setVerifiedMatchId: vi.fn(), setResultLoading: vi.fn(), setResultError: vi.fn(),
  };
}

describe('registering a Fritz game for rating', () => {
  beforeEach(() => { startLocalBotMatch.mockClear(); abandonLocalBotMatch.mockClear(); });

  it('control: a signed-in standalone game IS registered (so the next test proves something)', async () => {
    renderHook(() => useStandaloneFritzRatingSession(args('user-1', true)));
    await waitFor(() => expect(startLocalBotMatch).toHaveBeenCalledTimes(1));
    expect(startLocalBotMatch.mock.calls[0][0]).toMatchObject({ userId: 'user-1', fritzTier: 'master', dealSize: 7 });
  });

  it('the practice launch (no user, as for a guest): nothing is registered, even with the hook enabled', async () => {
    const { result } = renderHook(() => useStandaloneFritzRatingSession(args(null, true)));
    await new Promise((r) => setTimeout(r, 50));
    expect(startLocalBotMatch).not.toHaveBeenCalled();
    await result.current.abandonStandaloneFritzMatch();
    expect(abandonLocalBotMatch).not.toHaveBeenCalled();
  });
});
