import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FRITZ_POLICY_VERSION, getFritzPolicyContract } from '@racehorse/game-core';
import { buildDailyFritzPublishedChallenge } from './dailyFritzPublishedChallenge';

describe('Daily challenge policy stamp (verifier judges against the version pinned on the challenge)', () => {
  it('stamps the policy version and its contract on every published challenge', () => {
    const challenge = buildDailyFritzPublishedChallenge({ runDate: '2098-03-12' });
    expect(challenge.fritzPolicyVersion).toBe(FRITZ_POLICY_VERSION);
    expect(challenge.fritzPolicyContract).toBe(getFritzPolicyContract(FRITZ_POLICY_VERSION));
  });

  it('keeps the official Fritz policy free of wall-clock and random-number sources', () => {
    const source = readFileSync(join(__dirname, '../../packages/game-core/src/fritzPolicy.ts'), 'utf8');
    for (const banned of ['Date.now', 'new Date', 'Math.random', 'performance.now', 'setTimeout']) {
      expect(source.includes(banned), banned).toBe(false);
    }
  });
});
