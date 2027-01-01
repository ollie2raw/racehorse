import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application } from 'express';
import {
  DAILY_FRITZ_AUTHORITY_STATE_DIGEST_VERSION,
  DAILY_FRITZ_TRANSCRIPT_PROTOCOL_VERSION,
  FRITZ_POLICY_VERSION,
  GAME_RULES_VERSION,
  getFritzPolicyContract,
  isSupportedFritzPolicyVersion,
} from '@racehorse/game-core';
import { getDailyFritzSeed } from '../../dailyFritz';
import {
  buildDailyFritzPublishedChallenge,
  digestDailyFritzChallengeContent,
  getDailyFritzPublishedChallengeContent,
} from '../../dailyFritzPublishedChallenge';
import type { DailyFritzAttemptRecord, DailyFritzRunRecord } from '../stores/dailyFritzStore';
import type { DailyFritzPublishedChallenge } from '../../dailyFritzPublishedChallenge';

const {
  authUserMock,
  getAttemptMock,
  getAttemptByIdMock,
  upsertAttemptMock,
  getRunMock,
  getPublishedChallengeMock,
  publishChallengeMock,
  startCommandMock,
  startVerifiedMatchMock,
  countCompletedMock,
} = vi.hoisted(() => {
  process.env.DAILY_FRITZ_TRANSACTIONAL_COMMANDS = 'true';
  return {
  authUserMock: vi.fn(),
  getAttemptMock: vi.fn(),
  getAttemptByIdMock: vi.fn(),
  upsertAttemptMock: vi.fn(),
  getRunMock: vi.fn(),
  getPublishedChallengeMock: vi.fn(),
  publishChallengeMock: vi.fn(),
  startCommandMock: vi.fn(),
  startVerifiedMatchMock: vi.fn(),
  countCompletedMock: vi.fn(),
  };
});

const isGuestMock = vi.hoisted(() => vi.fn());
vi.mock('../../platform/auth/supabaseAuth', () => ({
  getAuthenticatedUserId: authUserMock,
  isGuestBearerToken: isGuestMock,
}));

vi.mock('../stores/dailyFritzStore', async () => {
  const actual = await vi.importActual<typeof import('../stores/dailyFritzStore')>(
    '../stores/dailyFritzStore',
  );
  return {
    ...actual,
    getDailyFritzAttempt: getAttemptMock,
    getDailyFritzAttemptById: getAttemptByIdMock,
    upsertDailyFritzAttempt: upsertAttemptMock,
    ensureDailyFritzRunForDate: getRunMock,
    countCompletedDailyFritzSetsForUser: countCompletedMock,
  };
});

vi.mock('../stores/dailyFritzPublishedChallengeStore', () => ({
  getDailyFritzPublishedChallenge: getPublishedChallengeMock,
  publishDailyFritzChallenge: publishChallengeMock,
}));

vi.mock('../stores/dailyFritzCommandStore', () => ({
  startDailyFritzAttemptCommand: startCommandMock,
}));

vi.mock('../../shared/verifiedSinglePlayerMatch', () => ({
  startVerifiedSinglePlayerMatch: startVerifiedMatchMock,
}));

vi.mock('./dailyFritzVerificationGlue', async () => {
  const actual = await vi.importActual<typeof import('./dailyFritzVerificationGlue')>(
    './dailyFritzVerificationGlue',
  );
  return {
    ...actual,
    DAILY_FRITZ_TRANSACTIONAL_COMMANDS_ENABLED: true,
    recordDailyFritzEventBestEffort: vi.fn().mockResolvedValue(undefined),
  };
});

import { registerDailyFritzRoutes } from './dailyFritz';

type Handler = (req: unknown, res: unknown) => unknown | Promise<unknown>;

function makeHarness() {
  const routes = new Map<string, Handler>();
  const app = {
    get(path: string, handler: Handler) { routes.set(`GET ${path}`, handler); },
    post(path: string, handler: Handler) { routes.set(`POST ${path}`, handler); },
  };
  registerDailyFritzRoutes(app as unknown as Application);

  return async function request(
    method: 'GET' | 'POST',
    path: string,
    input: { body?: Record<string, unknown> } = {},
  ) {
    const handler = routes.get(`${method} ${path}`);
    if (!handler) throw new Error(`Missing route ${method} ${path}`);
    let status = 200;
    let body: unknown;
    const res = {
      status(code: number) { status = code; return res; },
      json(value: unknown) { body = value; return res; },
      setHeader() { return res; },
      once() { return res; },
    };
    await handler({
      headers: {},
      params: {},
      query: {},
      body: input.body ?? {},
      method,
      path,
      get() { return undefined; },
    }, res);
    return { status, body: body as Record<string, unknown> };
  };
}

const RUN_DATE = '2026-09-05';
const USER_ID = 'user-1';
const ATTEMPT_ID = 'attempt-1';

// buildDailyFritzPublishedChallenge derives hands purely from runDate/gameNumber/dealSize —
// version-independent (that's the whole point of the fix) — so game 1's hands here always
// match what the route's own sanity check (publishedChallenge vs. run.handDeals) expects,
// regardless of which policy version is live.
const REFERENCE_CHALLENGE = buildDailyFritzPublishedChallenge({
  runDate: RUN_DATE,
  fritzTier: 'elite',
  dealSize: 7,
  winningScore: 60,
  publishedAt: '2026-09-04T07:02:01.363Z',
});

function baseRun(): DailyFritzRunRecord {
  return {
    runDate: RUN_DATE,
    seed: getDailyFritzSeed(RUN_DATE),
    fritzTier: 'elite',
    dealSize: 7,
    winningScore: 60,
    status: 'live',
    handDeals: REFERENCE_CHALLENGE.games[0].hands,
    generatedAt: '2026-09-04T07:02:01.363Z',
    invalidatedAt: null,
    metadata: {},
  };
}

/** A published challenge stamped with a real, still-supported *prior* policy version/contract
 * — simulating yesterday's day-ahead pre-generation, published before today's (unrelated)
 * FRITZ_POLICY_VERSION bump moved the live constant forward. Content is otherwise fully
 * self-consistent (the digest genuinely matches the package, and the version/contract pair is
 * internally valid), exactly like a real pre-bump row would be — not a malformed fixture. */
function stalePolicyPublishedChallenge(): DailyFritzPublishedChallenge {
  const current = REFERENCE_CHALLENGE;
  const stalePolicyVersion = current.fritzPolicyVersion - 1;
  if (!isSupportedFritzPolicyVersion(stalePolicyVersion)) {
    throw new Error('Test fixture assumes at least two supported Fritz policy versions exist.');
  }
  const stale: DailyFritzPublishedChallenge = {
    ...current,
    fritzPolicyVersion: stalePolicyVersion,
    fritzPolicyContract: getFritzPolicyContract(stalePolicyVersion),
  };
  const content = getDailyFritzPublishedChallengeContent(stale);
  return { ...stale, contentDigest: digestDailyFritzChallengeContent(content) };
}

function attemptPinnedTo(challenge: DailyFritzPublishedChallenge): DailyFritzAttemptRecord {
  return {
    id: ATTEMPT_ID,
    runDate: RUN_DATE,
    userId: USER_ID,
    status: 'started',
    currentHandIndex: 0,
    currentGameNumber: 1,
    revision: 1,
    challengeId: challenge.challengeId,
    challengeContractVersion: challenge.contractVersion,
    generationVersion: challenge.generationVersion,
    gameRulesVersion: challenge.gameRulesVersion,
    transcriptProtocolVersion: challenge.transcriptProtocolVersion,
    fritzPolicyVersion: challenge.fritzPolicyVersion,
    rankingVersion: challenge.rankingVersion,
    authoritySchemaVersion: 1,
    startedAt: '2026-09-05T07:04:00.000Z',
    completedAt: null,
    verifiedMatchId: 'verified-match-1',
    completionHash: null,
    result: {
      authority_contract: {
        transcriptProtocolVersion: challenge.transcriptProtocolVersion,
        gameRulesVersion: challenge.gameRulesVersion,
        fritzPolicyVersion: challenge.fritzPolicyVersion,
        fritzPolicyContract: challenge.fritzPolicyContract,
        stateDigestVersion: 1,
        stateDigestRequired: true,
        clientRelease: 'test',
        challengeId: challenge.challengeId,
        runFingerprint: 'fingerprint-1',
      },
      verification_status: 'in_progress',
    },
    finalScore: null,
    opponentScore: null,
    pointDiff: null,
    won: null,
    movesUsed: null,
    handsPlayed: null,
  };
}

// A real, currently-supported client request — matching what an up-to-date client actually
// sends, i.e. the exact situation that broke: a fully valid, current-code client hitting a
// challenge published a day earlier under an older policy stamp.
function startBody() {
  return {
    verification_protocol_version: DAILY_FRITZ_TRANSCRIPT_PROTOCOL_VERSION,
    game_rules_version: GAME_RULES_VERSION,
    fritz_policy_version: FRITZ_POLICY_VERSION,
    fritz_policy_contract: getFritzPolicyContract(FRITZ_POLICY_VERSION),
    state_digest_version: DAILY_FRITZ_AUTHORITY_STATE_DIGEST_VERSION,
    supported_transcript_protocol_versions: [DAILY_FRITZ_TRANSCRIPT_PROTOCOL_VERSION],
    supported_state_digest_versions: [DAILY_FRITZ_AUTHORITY_STATE_DIGEST_VERSION],
    supported_fritz_policies: [{
      version: FRITZ_POLICY_VERSION,
      contract: getFritzPolicyContract(FRITZ_POLICY_VERSION),
    }],
  };
}


const VARIANT_ID = 'daily-fritz:2026-09-05:r2:s1:newcomer';
const BASE_ID = 'daily-fritz:2026-09-05:r2:s1';
const VARIANT_CHALLENGE = buildDailyFritzPublishedChallenge({
  runDate: RUN_DATE, fritzTier: 'standard', variant: 'newcomer', dealSize: 7, winningScore: 60, publishedAt: '2026-09-04T07:02:01.363Z',
});

let variantPublished = false;

describe('daily-fritz /start newcomer ramp', () => {
  const request = makeHarness();
  const originalFlag = process.env.DAILY_FRITZ_NEWCOMER_RAMP;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.DAILY_FRITZ_NEWCOMER_RAMP;
    authUserMock.mockResolvedValue(USER_ID);
    isGuestMock.mockResolvedValue(false);
    getRunMock.mockResolvedValue(baseRun());
    getAttemptMock.mockResolvedValue(null);
    startVerifiedMatchMock.mockResolvedValue({ matchId: 'verified-match-1' });
    upsertAttemptMock.mockImplementation(async (record: DailyFritzAttemptRecord) => record);
    variantPublished = false;
    getPublishedChallengeMock.mockImplementation(async (id: string) =>
      id === VARIANT_ID ? (variantPublished ? VARIANT_CHALLENGE : null) : id === BASE_ID ? REFERENCE_CHALLENGE : null);
    publishChallengeMock.mockImplementation(async (challenge: DailyFritzPublishedChallenge) => {
      if (challenge.variant === 'newcomer') variantPublished = true;
      return challenge;
    });
    startCommandMock.mockImplementation(async (input: { challengeId: string }) => {
      getAttemptByIdMock.mockResolvedValue(attemptPinnedTo(input.challengeId === VARIANT_ID ? VARIANT_CHALLENGE : REFERENCE_CHALLENGE));
      return { outcome: 'committed', response: { attempt_id: ATTEMPT_ID, created: true }, committedRevision: 1 };
    });
  });
  afterEach(() => {
    if (originalFlag === undefined) delete process.env.DAILY_FRITZ_NEWCOMER_RAMP;
    else process.env.DAILY_FRITZ_NEWCOMER_RAMP = originalFlag;
  });

  it('guest play off: a guest token cannot start a new set, and nothing is created', async () => {
    isGuestMock.mockResolvedValue(true);
    const result = await request('POST', '/api/daily-fritz/start', { body: startBody() });
    expect(result.status).toBe(403);
    expect(result.body.code).toBe('guest_play_off');
    expect(startCommandMock).not.toHaveBeenCalled();
    expect(upsertAttemptMock).not.toHaveBeenCalled();
  });

  it('guest play switched off mid-set: a guest may still finish the set they started', async () => {
    isGuestMock.mockResolvedValue(true);
    getAttemptMock.mockResolvedValue(attemptPinnedTo(REFERENCE_CHALLENGE));
    const result = await request('POST', '/api/daily-fritz/start', { body: startBody() });
    expect(result.status).toBe(200);
    expect(startCommandMock).not.toHaveBeenCalled();
  });

  it('a newcomer is pinned to the standard variant: same hands, standard tier, marker in the answer', async () => {
    countCompletedMock.mockResolvedValue(0);
    const result = await request('POST', '/api/daily-fritz/start', { body: startBody() });
    expect(result.status).toBe(200);
    expect(publishChallengeMock).toHaveBeenCalledTimes(1);
    expect(publishChallengeMock.mock.calls[0]?.[0]).toMatchObject({ challengeId: VARIANT_ID, fritzTier: 'standard', variant: 'newcomer' });
    expect(startCommandMock.mock.calls[0]?.[0]).toMatchObject({ challengeId: VARIANT_ID, operationId: `start:${VARIANT_ID}` });
    expect(result.body.fritz_tier).toBe('standard');
    expect(result.body.newcomer_ramp).toBe(true);
    expect(result.body.challenge_id).toBe(VARIANT_ID);
    expect(result.body.first_hand).toEqual(REFERENCE_CHALLENGE.games[0].hands[0]);
    expect(startVerifiedMatchMock).not.toHaveBeenCalled(); // created by the start command itself
  });

  it('a veteran (3 or more completed sets) is exactly as today: base challenge, elite, no marker', async () => {
    countCompletedMock.mockResolvedValue(3);
    const result = await request('POST', '/api/daily-fritz/start', { body: startBody() });
    expect(result.status).toBe(200);
    expect(startCommandMock.mock.calls[0]?.[0]).toMatchObject({ challengeId: BASE_ID });
    expect(result.body.fritz_tier).toBe('elite');
    expect(result.body.newcomer_ramp).toBe(false);
    expect(result.body.challenge_id).toBe(BASE_ID);
  });

  it('with the kill switch off nobody is counted and everyone gets today\'s behaviour', async () => {
    process.env.DAILY_FRITZ_NEWCOMER_RAMP = 'false';
    countCompletedMock.mockResolvedValue(0);
    const result = await request('POST', '/api/daily-fritz/start', { body: startBody() });
    expect(countCompletedMock).not.toHaveBeenCalled();
    expect(startCommandMock.mock.calls[0]?.[0]).toMatchObject({ challengeId: BASE_ID });
    expect(result.body.fritz_tier).toBe('elite');
    expect(result.body.newcomer_ramp).toBe(false);
  });

  it('when the variant cannot be published (migration not applied) the start still succeeds on today\'s challenge', async () => {
    countCompletedMock.mockResolvedValue(0);
    publishChallengeMock.mockImplementation(async (challenge: DailyFritzPublishedChallenge) => {
      if (challenge.variant === 'newcomer') throw new Error('duplicate key value violates unique constraint "daily_fritz_published_challenges_date_version_key"');
      return challenge;
    });
    const result = await request('POST', '/api/daily-fritz/start', { body: startBody() });
    expect(result.status).toBe(200);
    expect(startCommandMock.mock.calls[0]?.[0]).toMatchObject({ challengeId: BASE_ID });
    expect(result.body.fritz_tier).toBe('elite');
    expect(result.body.newcomer_ramp).toBe(false);
  });

  it('when counting fails the player is treated as a veteran and the start still succeeds', async () => {
    countCompletedMock.mockRejectedValue(new Error('db down'));
    const result = await request('POST', '/api/daily-fritz/start', { body: startBody() });
    expect(result.status).toBe(200);
    expect(startCommandMock.mock.calls[0]?.[0]).toMatchObject({ challengeId: BASE_ID });
  });

  it('a resumed attempt keeps its pinned variant and is never re-decided', async () => {
    variantPublished = true;
    const pinned = attemptPinnedTo(VARIANT_CHALLENGE);
    getAttemptMock.mockResolvedValue(pinned);
    countCompletedMock.mockResolvedValue(9);
    const result = await request('POST', '/api/daily-fritz/start', { body: startBody() });
    expect(result.status).toBe(200);
    expect(countCompletedMock).not.toHaveBeenCalled();
    expect(startCommandMock).not.toHaveBeenCalled();
    expect(result.body.fritz_tier).toBe('standard');
    expect(result.body.newcomer_ramp).toBe(true);
    expect(result.body.challenge_id).toBe(VARIANT_ID);
  });
});
