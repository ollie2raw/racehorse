// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getJourneyNodeById } from './journeyChapters';
import { buildJourneyBotTrial } from './journeyLaunch';
import { abandonJourneyMatchAttempt, beginJourneyMatchAttempt, recordJourneyMatchOutcome } from './journeyMatchOutcome';
import { loadRivalRecord } from './journeyRivalRecord';
import type { JourneyNodeWithStatus } from './journeyTypes';
import { markJourneyNodeCompleted } from './journeyStorage';

/**
 * The real path, no seeding: launch builds the challenge, the match begins an attempt, game over records the outcome
 * (the same calls soloPlayRoutes makes), and the rivalry record reads it back. Covers the seam between the recorder
 * and the reader that the unit tests (seeded attempts) and the screen tests do not.
 */

const NODE_ID = 'ch1-n02'; // Dot's Table

function challenge() {
  const node = { ...getJourneyNodeById(NODE_ID)!, status: 'current' } as JourneyNodeWithStatus;
  const built = buildJourneyBotTrial(node);
  if (!built) throw new Error('Dot’s Table should be launchable');
  return built;
}

let clock = Date.parse('2026-12-01T10:00:00Z');
/** One finished match through the real recorder. */
function finishMatch(won: boolean) {
  clock += 60_000;
  vi.setSystemTime(clock);
  const started = beginJourneyMatchAttempt(challenge());
  recordJourneyMatchOutcome({ attemptId: started.attemptId!, nodeId: NODE_ID, won, finalScore: won ? { you: 30, bot: 18 } : { you: 12, bot: 30 } });
  return started.attemptId!;
}

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  markJourneyNodeCompleted('ch1-n07'); // unlocks Dot's Table
});

describe('rivalry record from the real recording path', () => {
  it('starts empty and carries the rival name from the node into the attempt', () => {
    expect(challenge().rivalName).toBe('Dot');
    expect(loadRivalRecord('Dot', NODE_ID)).toMatchObject({ wins: 0, losses: 0, recent: [], nodeLastResult: null });
  });

  it('records a loss and a win as losses and wins, newest first, on the node', () => {
    finishMatch(false);
    expect(loadRivalRecord('Dot', NODE_ID)).toMatchObject({ wins: 0, losses: 1, recent: ['L'], lastResult: 'L', nodeLastResult: 'L' });
    finishMatch(true);
    expect(loadRivalRecord('Dot', NODE_ID)).toMatchObject({ wins: 1, losses: 1, recent: ['W', 'L'], lastResult: 'W', nodeLastResult: 'W' });
  });

  it('counts replays after the node is complete, and a rematch as its own match', () => {
    finishMatch(true); // completes the node
    finishMatch(false); // replay of a completed node
    const first = beginJourneyMatchAttempt(challenge());
    abandonJourneyMatchAttempt(first.attemptId); // leaving instead of finishing
    finishMatch(true);
    expect(loadRivalRecord('Dot', NODE_ID)).toMatchObject({ wins: 2, losses: 1, recent: ['W', 'L', 'W'] });
  });

  it('does not count an abandoned or unfinished match, or a result for a different rival', () => {
    const left = beginJourneyMatchAttempt(challenge());
    abandonJourneyMatchAttempt(left.attemptId);
    beginJourneyMatchAttempt(challenge()); // still in progress
    expect(loadRivalRecord('Dot', NODE_ID)).toMatchObject({ wins: 0, losses: 0 });
    finishMatch(true);
    expect(loadRivalRecord('Marlow')).toMatchObject({ wins: 0, losses: 0 });
  });

  it('settles a recorded result once: recording the same attempt again does not change the record', () => {
    const id = finishMatch(false);
    recordJourneyMatchOutcome({ attemptId: id, nodeId: NODE_ID, won: true, finalScore: { you: 40, bot: 3 } });
    expect(loadRivalRecord('Dot', NODE_ID)).toMatchObject({ wins: 0, losses: 1, recent: ['L'] });
  });
});
