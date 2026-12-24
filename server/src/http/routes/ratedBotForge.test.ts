import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FRITZ_MASTER_ID } from '../../ranking/glicko2';
import type { VerifiedSinglePlayerMatch } from '../../shared/verifiedSinglePlayerMatch';
import { registerGhostRoutes } from './ghost';
import {
  createRankedDealSnapshot,
  type RankedDealSnapshot,
  type RankedMoveSequenceEntry,
} from '../../ghost/rankedDealAuthority';
import { mutateOnePlayedTile } from '../../testing/rankedDealSelfPlay';
import { playRatedBotGame } from '../../testing/ratedBotSelfPlay';
import {
  RATED_BOT_MAX_REFUSALS_PER_MATCH,
  getRatedBotPolicyCounters,
  resetRatedBotPolicyStateForTests,
} from '../../ghost/ratedBotPolicy';

const policyFault = vi.hoisted(() => ({ throwNow: false }));
vi.mock('@racehorse/game-core', async (importOriginal) => {
  const original = await importOriginal<typeof import('@racehorse/game-core')>();
  return {
    ...original,
    isOptimalOfficialFritzPlay: (input: Parameters<typeof original.isOptimalOfficialFritzPlay>[0]) => {
      if (policyFault.throwNow) throw new Error('simulated policy fault');
      return original.isOptimalOfficialFritzPlay(input);
    },
  };
});

/**
 * FORGE TESTS for rated Fritz authority (docs/design/rated-bot-authority.md).
 *
 * Each case builds a submission a dishonest client could send and asserts the server refuses to rate it.
 * The policy cases run with the policy replay in ENFORCE mode; the legality, replay and concurrency cases
 * hold in every mode and pin behaviour that already exists.
 */

const USER_ID = '11111111-1111-4111-8111-111111111111';
const LOCAL_MATCH_ID = 'local-forge-1';
const MATCH_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const WINNING_SCORE = 20;

type RouteHandler = (req: any, res: any) => unknown | Promise<unknown>;

function toBodyLog(moveLog: RankedMoveSequenceEntry[]) {
  return moveLog.map((entry) => ({
    turn: entry.turn,
    actor: entry.actor === 'you' ? 'you' : 'ghost',
    board_state: 'board:empty',
    tile_played: entry.tile ?? null,
    branch: entry.action === 'draw' ? 'draw' : entry.action === 'pass' ? 'pass' : entry.position ?? 'left',
    hand_before: ['0|0'],
    score_delta: 0,
  }));
}

function makeHarness(snapshot: RankedDealSnapshot, tier: 'master' = 'master') {
  const routes = new Map<string, RouteHandler>();
  const app = {
    get: (path: string, handler: RouteHandler) => routes.set(`GET ${path}`, handler),
    post: (path: string, handler: RouteHandler) => routes.set(`POST ${path}`, handler),
  };
  const match: VerifiedSinglePlayerMatch = {
    matchId: MATCH_ID,
    userId: USER_ID,
    localMatchId: LOCAL_MATCH_ID,
    mode: 'fritz',
    opponentUserId: FRITZ_MASTER_ID,
    fritzTier: tier,
    status: 'started',
    startedAt: new Date().toISOString(),
    completedAt: null,
    completionHash: null,
    completionResult: null,
    dealSnapshot: snapshot,
  };
  const completeCalls: Array<Record<string, unknown>> = [];
  registerGhostRoutes(app as any, {
    getAuthenticatedUserId: async () => USER_ID,
    isFritzId: (id: string) => id === FRITZ_MASTER_ID,
    getVerifiedSinglePlayerMatch: async () => match,
    persistVerifiedSinglePlayerMatch: async (record) => Object.assign(match, record),
    startVerifiedSinglePlayerMatch: async () => match,
    isSafeGhostMoveLog: (raw): raw is Array<Record<string, unknown>> => Array.isArray(raw) && raw.length > 0,
    buildGhostCompletionHash: ({ finalScore, opponentScore, moveLog }) =>
      `${finalScore}:${opponentScore}:${moveLog.length}`,
    writeMatchActivity: async () => null,
    formatFritzActivityOpponentLabel: () => 'Fritz Master',
    supabaseFetch: async (path: string) =>
      String(path).includes('bot_match_pending') ? [{ id: 'pending-1', resolved: false }] : [],
    completeGhostGame: async (params) => {
      completeCalls.push(params as unknown as Record<string, unknown>);
      return {
        newRating: 800,
        ratingDelta: 0,
        glickoRating: 810,
        glickoDelta: 10,
        playerScore: Math.round(params.finalScore),
        ghostScore: Math.round(params.opponentScore),
        playerWon: params.finalScore > params.opponentScore,
        compositeLog: { generatedAt: new Date().toISOString(), sourceGameIds: [], states: [], recentGameStyles: [] },
        styleProfile: null,
      };
    },
  });
  return {
    match,
    completeCalls,
    async complete(moveLog: RankedMoveSequenceEntry[]) {
      const handler = routes.get('POST /api/ghost/complete')!;
      let status = 200;
      let body: any;
      const res = {
        status: (code: number) => {
          status = code;
          return res;
        },
        json: (payload: unknown) => {
          body = payload;
          return res;
        },
        setHeader: () => res,
      };
      await handler(
        {
          body: {
            userId: USER_ID,
            matchId: MATCH_ID,
            opponentUserId: FRITZ_MASTER_ID,
            localMatchId: LOCAL_MATCH_ID,
            finalScore: 0,
            opponentScore: 0,
            moveLog: toBodyLog(moveLog),
            playerMoveLog: toBodyLog(moveLog.filter((entry) => entry.actor === 'you')),
          },
          headers: {},
        },
        res,
      );
      return { status, body };
    },
  };
}

function snapshotFor(seed: string): RankedDealSnapshot {
  return createRankedDealSnapshot({ seed, dealSize: 7, winningScore: WINNING_SCORE, matchStarter: 'you' }).snapshot;
}

describe('rated Fritz forge tests (policy replay ENFORCE)', () => {
  beforeEach(() => {
    resetRatedBotPolicyStateForTests();
    vi.stubEnv('RATED_BOT_POLICY_REPLAY', 'enforce');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('control: a game whose bot plays the official policy is rated, scored from the server replay', async () => {
    const snapshot = snapshotFor('forge-control-seed-1');
    const game = playRatedBotGame(snapshot, { tier: 'master', botStrategy: 'official' });
    const harness = makeHarness(snapshot);
    const response = await harness.complete(game.moveLog);
    expect(response.status).toBe(200);
    expect(harness.completeCalls).toHaveLength(1);
    expect(harness.completeCalls[0]?.finalScore).toBe(game.playerScore);
    expect(harness.completeCalls[0]?.applyGlicko).toBe(true);
  });

  it('FORGE: a legal but weak bot line is rejected and nothing is rated', async () => {
    const snapshot = snapshotFor('forge-weak-seed-1');
    const game = playRatedBotGame(snapshot, { tier: 'master', botStrategy: 'weak' });
    expect(game.weakBotPlays).toBeGreaterThan(3);
    const harness = makeHarness(snapshot);
    const response = await harness.complete(game.moveLog);
    expect(response.status).toBe(409);
    expect(harness.completeCalls).toEqual([]);
    expect(harness.match.status).not.toBe('completed');
  });

  it('FORGE: a bot line produced for a weaker tier is rejected against the session tier', async () => {
    // Deterministic fixture: the Rookie official line contains a play that is not a top-scoring Master play.
    const snapshot = snapshotFor('forge-tier-0-seed');
    const game = playRatedBotGame(snapshot, { tier: 'rookie', botStrategy: 'official', judgeTier: 'master' });
    expect(game.judgeDeviations).toBeGreaterThan(0);
    const harness = makeHarness(snapshot, 'master');
    const response = await harness.complete(game.moveLog);
    expect(response.status).toBe(409);
    expect(harness.completeCalls).toEqual([]);
  });

  it('FORGE: a game containing an illegal move is rejected', async () => {
    const snapshot = snapshotFor('forge-illegal-seed-1');
    const game = playRatedBotGame(snapshot, { tier: 'master', botStrategy: 'official' });
    const harness = makeHarness(snapshot);
    const response = await harness.complete(mutateOnePlayedTile(game.moveLog));
    expect(response.status).toBe(409);
    expect(harness.completeCalls).toEqual([]);
  });

  it('FORGE: a game played from a different deal than the server holds is rejected', async () => {
    const claimed = snapshotFor('forge-claimed-seed-A');
    const game = playRatedBotGame(claimed, { tier: 'master', botStrategy: 'official' });
    const harness = makeHarness(snapshotFor('forge-server-seed-B'));
    const response = await harness.complete(game.moveLog);
    expect(response.status).toBe(409);
    expect(harness.completeCalls).toEqual([]);
  });

  it('FORGE: resubmitting a finished game is a no-op that returns the stored result', async () => {
    const snapshot = snapshotFor('forge-replay-seed-1');
    const game = playRatedBotGame(snapshot, { tier: 'master', botStrategy: 'official' });
    const harness = makeHarness(snapshot);
    const first = await harness.complete(game.moveLog);
    const second = await harness.complete(game.moveLog);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body.replayed).toBe(true);
    expect(harness.completeCalls).toHaveLength(1);
  });

  it('FORGE: a different line submitted after the game was finalized is refused', async () => {
    const snapshot = snapshotFor('forge-replay-seed-2');
    const honest = playRatedBotGame(snapshot, { tier: 'master', botStrategy: 'official' });
    const other = playRatedBotGame(snapshot, { tier: 'master', botStrategy: 'weak' });
    const harness = makeHarness(snapshot);
    await harness.complete(honest.moveLog);
    const second = await harness.complete(other.moveLog);
    expect(second.status).toBe(409);
    expect(harness.completeCalls).toHaveLength(1);
  });

  it('FORGE: concurrent submissions of one game rate it exactly once', async () => {
    const snapshot = snapshotFor('forge-concurrent-seed-1');
    const game = playRatedBotGame(snapshot, { tier: 'master', botStrategy: 'official' });
    const harness = makeHarness(snapshot);
    const results = await Promise.all([harness.complete(game.moveLog), harness.complete(game.moveLog)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(harness.completeCalls).toHaveLength(1);
  });

  it('FORGE: an oversized move log is refused and nothing is rated', async () => {
    const snapshot = snapshotFor('forge-size-seed-1');
    const game = playRatedBotGame(snapshot, { tier: 'master', botStrategy: 'official' });
    const padded = Array.from({ length: 4001 }, (_, i) => ({ ...game.moveLog[i % game.moveLog.length]!, turn: i + 1 }));
    const harness = makeHarness(snapshot);
    const response = await harness.complete(padded);
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expect(harness.completeCalls).toEqual([]);
  });
});

describe('rated Fritz policy replay kill switch', () => {
  beforeEach(() => {
    resetRatedBotPolicyStateForTests();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('off (unset) rates a weak legal line exactly as before', async () => {
    const snapshot = snapshotFor('forge-weak-seed-1');
    const game = playRatedBotGame(snapshot, { tier: 'master', botStrategy: 'weak' });
    const harness = makeHarness(snapshot);
    const response = await harness.complete(game.moveLog);
    expect(response.status).toBe(200);
    expect(harness.completeCalls).toHaveLength(1);
    expect(getRatedBotPolicyCounters().checked).toBe(0);
  });

  it('an unrecognised value is off, not enforce', async () => {
    vi.stubEnv('RATED_BOT_POLICY_REPLAY', 'true');
    const snapshot = snapshotFor('forge-weak-seed-1');
    const game = playRatedBotGame(snapshot, { tier: 'master', botStrategy: 'weak' });
    const harness = makeHarness(snapshot);
    expect((await harness.complete(game.moveLog)).status).toBe(200);
  });

  it('observe rates the weak line and counts it as would-refuse', async () => {
    vi.stubEnv('RATED_BOT_POLICY_REPLAY', 'observe');
    const snapshot = snapshotFor('forge-weak-seed-1');
    const game = playRatedBotGame(snapshot, { tier: 'master', botStrategy: 'weak' });
    const harness = makeHarness(snapshot);
    const response = await harness.complete(game.moveLog);
    expect(response.status).toBe(200);
    expect(harness.completeCalls).toHaveLength(1);
    expect(getRatedBotPolicyCounters()).toMatchObject({ checked: 1, wouldRefuse: 1, refused: 0 });
  });

  it('observe does not count an honest policy game', async () => {
    vi.stubEnv('RATED_BOT_POLICY_REPLAY', 'observe');
    const snapshot = snapshotFor('forge-control-seed-1');
    const game = playRatedBotGame(snapshot, { tier: 'master', botStrategy: 'official' });
    const harness = makeHarness(snapshot);
    expect((await harness.complete(game.moveLog)).status).toBe(200);
    expect(getRatedBotPolicyCounters()).toMatchObject({ checked: 1, wouldRefuse: 0, refused: 0 });
  });

  it('enforce stops replaying a match after repeated refused submissions', async () => {
    vi.stubEnv('RATED_BOT_POLICY_REPLAY', 'enforce');
    const snapshot = snapshotFor('forge-weak-seed-1');
    const game = playRatedBotGame(snapshot, { tier: 'master', botStrategy: 'weak' });
    const harness = makeHarness(snapshot);
    for (let i = 0; i < RATED_BOT_MAX_REFUSALS_PER_MATCH; i += 1) {
      expect((await harness.complete(game.moveLog)).status).toBe(409);
    }
    expect(getRatedBotPolicyCounters().refused).toBe(RATED_BOT_MAX_REFUSALS_PER_MATCH);
    const capped = await harness.complete(game.moveLog);
    expect(capped.status).toBe(409);
    expect(getRatedBotPolicyCounters()).toMatchObject({
      refused: RATED_BOT_MAX_REFUSALS_PER_MATCH,
      cappedAfterRefusals: 1,
    });
    expect(harness.completeCalls).toEqual([]);
  });
});

describe('rated Fritz policy replay: failure handling', () => {
  beforeEach(() => {
    resetRatedBotPolicyStateForTests();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    policyFault.throwNow = false;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  for (const mode of ['observe', 'enforce']) {
    it(`${mode}: an internal error in the policy comparison never refuses an honest game (fails open, logged)`, async () => {
      vi.stubEnv('RATED_BOT_POLICY_REPLAY', mode);
      const snapshot = snapshotFor('forge-control-seed-1');
      const game = playRatedBotGame(snapshot, { tier: 'master', botStrategy: 'official' });
      const harness = makeHarness(snapshot);
      policyFault.throwNow = true;
      const response = await harness.complete(game.moveLog);
      expect(response.status).toBe(200);
      expect(harness.completeCalls).toHaveLength(1);
      expect(getRatedBotPolicyCounters().policyErrors).toBe(1);
      expect(getRatedBotPolicyCounters().refused).toBe(0);
    });
  }

  it('only policy refusals count toward the per-match cap, not failed replays', async () => {
    vi.stubEnv('RATED_BOT_POLICY_REPLAY', 'enforce');
    const snapshot = snapshotFor('forge-cap-seed-1');
    const game = playRatedBotGame(snapshot, { tier: 'master', botStrategy: 'official' });
    const harness = makeHarness(snapshot);
    const broken = mutateOnePlayedTile(game.moveLog);
    for (let i = 0; i < RATED_BOT_MAX_REFUSALS_PER_MATCH + 2; i += 1) {
      expect((await harness.complete(broken)).status).toBe(409);
    }
    expect((await harness.complete(game.moveLog)).status).toBe(200);
    expect(harness.completeCalls).toHaveLength(1);
  });
});
