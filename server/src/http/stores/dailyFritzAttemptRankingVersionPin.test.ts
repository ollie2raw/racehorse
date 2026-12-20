/**
 * What an attempt stores about its ranking version depends on DAILY_FRITZ_TRANSACTIONAL_COMMANDS. This pins the facts the ranking-version fallback relies on:
 * with the flag on the attempt row carries `ranking_version`; with it off the column is neither written nor selected, so such attempts are always unpinned.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { toDailyFritzAttemptRow, type DailyFritzAttemptRecord } from './dailyFritzStore';

const record = {
  id: 'a1', runDate: '2026-12-23', userId: 'u1', status: 'started', currentHandIndex: 0,
  currentGameNumber: 1, revision: 1, challengeId: 'c1', challengeContractVersion: 1, generationVersion: 1, gameRulesVersion: 1,
  transcriptProtocolVersion: 2, fritzPolicyVersion: 1, rankingVersion: 2, authoritySchemaVersion: 1,
  startedAt: '2026-12-23T00:00:00.000Z', completedAt: null, verifiedMatchId: null, completionHash: null, result: null,
  finalScore: null, opponentScore: null, pointDiff: null, won: null, movesUsed: null, handsPlayed: null,
} as unknown as DailyFritzAttemptRecord;

const original = process.env.DAILY_FRITZ_TRANSACTIONAL_COMMANDS;
afterEach(() => {
  if (original === undefined) delete process.env.DAILY_FRITZ_TRANSACTIONAL_COMMANDS;
  else process.env.DAILY_FRITZ_TRANSACTIONAL_COMMANDS = original;
});

describe('does an attempt row pin ranking_version?', () => {
  it('flag on: yes, from the published challenge', () => {
    process.env.DAILY_FRITZ_TRANSACTIONAL_COMMANDS = 'true';
    expect(toDailyFritzAttemptRow(record)).toMatchObject({ ranking_version: 2, challenge_id: 'c1' });
  });

  it('flag off: no, the column is not written', () => {
    process.env.DAILY_FRITZ_TRANSACTIONAL_COMMANDS = 'false';
    expect(toDailyFritzAttemptRow(record)).not.toHaveProperty('ranking_version');
    delete process.env.DAILY_FRITZ_TRANSACTIONAL_COMMANDS;
    expect(toDailyFritzAttemptRow(record)).not.toHaveProperty('ranking_version');
  });
});
