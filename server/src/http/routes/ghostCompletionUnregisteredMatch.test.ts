/**
 * A completion for a match that was never registered (POST /api/bot-matches/local/start creates the only registration) writes nothing: 404, no ranked game,
 * no rating. This is the server half of the proof that an unrated Quick Match Fritz practice game, which never registers, cannot move a rating
 * (docs/quick-match-fritz-backfill-design.md section 7). Same harness as ghostCompletionCutoverGate.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VerifiedSinglePlayerMatch } from '../../shared/verifiedSinglePlayerMatch';

vi.mock('../../supabaseUtils', () => ({
  supabaseFetch: vi.fn(async (path: string) => {
    if (String(path).includes('rating_cutover_gate')) {
      return [{ quiesced: false, quiesced_at: null, enabled_boot_id: null, reason: null, ghost_expand_applied_at: null }];
    }
    return [];
  }),
}));

import { registerGhostRoutes } from './ghost';
import { resetRatingCutoverGateForTests, setLegacyRatingWritersEnforcedForTests } from '../../ranking/ratingCutoverGate';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const MATCH_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function harness(registered: VerifiedSinglePlayerMatch | null, fritz: boolean) {
  const routes = new Map<string, (req: any, res: any) => Promise<void>>();
  const completeGhostGame = vi.fn();
  const persist = vi.fn();
  const writeMatchActivity = vi.fn(async () => null);
  const supabaseFetch = vi.fn(async () => [] as never);
  registerGhostRoutes({
    get: (p: string, h: any) => routes.set(`GET ${p}`, h),
    post: (p: string, h: any) => routes.set(`POST ${p}`, h),
  } as any, {
    getAuthenticatedUserId: async () => USER_ID,
    isFritzId: () => fritz,
    getVerifiedSinglePlayerMatch: async () => registered,
    persistVerifiedSinglePlayerMatch: persist as never,
    startVerifiedSinglePlayerMatch: async () => { throw new Error('start must not be called by a completion'); },
    isSafeGhostMoveLog: (raw): raw is Array<Record<string, unknown>> => Array.isArray(raw) && raw.length > 0,
    buildGhostCompletionHash: () => 'hash',
    writeMatchActivity,
    formatFritzActivityOpponentLabel: () => 'Fritz',
    supabaseFetch,
    completeGhostGame: completeGhostGame as never,
    getGhostProfileSummary: (async () => ({ compositeLog: null })) as never,
  });
  async function complete(body: Record<string, unknown>) {
    let status = 200;
    let payload: any;
    const res = { status: (c: number) => { status = c; return res; }, json: (p: unknown) => { payload = p; return res; }, setHeader: () => undefined };
    await routes.get('POST /api/ghost/complete')!({ headers: {}, body }, res);
    return { status, payload };
  }
  return { complete, completeGhostGame, persist, writeMatchActivity, supabaseFetch };
}

const fritzBody = {
  userId: USER_ID, matchId: MATCH_ID, opponentUserId: 'fritz:master', finalScore: 60, opponentScore: 30, localMatchId: 'local-1',
  moveLog: [{ turn: 1, actor: 'you', board_state: 'b', tile_played: '1|1', branch: 'left', hand_before: ['1|1'], score_delta: 0 }],
};

beforeEach(() => setLegacyRatingWritersEnforcedForTests(true));
afterEach(() => resetRatingCutoverGateForTests());

describe('completing a game that was never registered', () => {
  it('a Fritz completion with no registered match is a 404 that writes no ranked game, no rating, no activity', async () => {
    const h = harness(null, true);
    const { status, payload } = await h.complete(fritzBody);
    expect(status).toBe(404);
    expect(payload).toMatchObject({ error: 'Verified match not found.' });
    expect(h.completeGhostGame).not.toHaveBeenCalled();
    expect(h.persist).not.toHaveBeenCalled();
    expect(h.writeMatchActivity).not.toHaveBeenCalled();
    expect(h.supabaseFetch).not.toHaveBeenCalled();
  });

  it('the same for a ghost completion', async () => {
    const h = harness(null, false);
    const { status } = await h.complete({ ...fritzBody, opponentUserId: '22222222-2222-4222-8222-222222222222' });
    expect(status).toBe(404);
    expect(h.completeGhostGame).not.toHaveBeenCalled();
    expect(h.persist).not.toHaveBeenCalled();
  });
});
