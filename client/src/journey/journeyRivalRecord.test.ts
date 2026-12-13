// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JourneyAttempt, JourneyAttemptState } from './journeyAttempts';
import { RIVAL_RECENT_LIMIT, loadRivalRecord, summarizeRivalRecord } from './journeyRivalRecord';
import { setJourneyStorageUser } from './journeyStorageScope';

function att(id: string, outcome: JourneyAttemptState, endedAt: string | null, rival: string | null = 'Dot', over: Partial<JourneyAttempt> = {}): JourneyAttempt {
  return {
    attemptId: id,
    nodeId: 'ch1-n02',
    kind: 'match',
    outcome,
    startedAt: '2026-03-01T10:00:00.000Z',
    endedAt,
    ownerId: null,
    heartbeatAt: null,
    detail: rival === null ? {} : { rival },
    ...over,
  };
}
const t = (n: number) => `2026-03-01T12:${String(n).padStart(2, '0')}:00.000Z`;

beforeEach(() => {
  window.localStorage.clear();
  setJourneyStorageUser(null);
});
afterEach(() => {
  setJourneyStorageUser(null);
  vi.useRealTimers();
});

describe('summarizeRivalRecord', () => {
  it('returns an empty record for empty history', () => {
    expect(summarizeRivalRecord([], 'Dot')).toEqual({ rival: 'Dot', wins: 0, losses: 0, recent: [], lastResult: null, nodeLastResult: null });
  });

  it('counts wins only', () => {
    const r = summarizeRivalRecord([att('a', 'won', t(1)), att('b', 'won', t(2))], 'Dot');
    expect(r).toMatchObject({ wins: 2, losses: 0, recent: ['W', 'W'], lastResult: 'W' });
  });

  it('counts losses only', () => {
    const r = summarizeRivalRecord([att('a', 'lost', t(1)), att('b', 'lost', t(2))], 'Dot');
    expect(r).toMatchObject({ wins: 0, losses: 2, recent: ['L', 'L'], lastResult: 'L' });
  });

  it('orders newest first by endedAt regardless of input order, caps recent but keeps full totals', () => {
    const attempts = [
      att('e', 'won', t(5)),
      att('a', 'lost', t(1)),
      att('g', 'lost', t(7)),
      att('c', 'won', t(3)),
      att('b', 'won', t(2)),
      att('f', 'won', t(6)),
      att('d', 'lost', t(4)),
    ];
    const r = summarizeRivalRecord(attempts, 'Dot');
    expect(RIVAL_RECENT_LIMIT).toBe(5);
    expect(r.recent).toEqual(['L', 'W', 'W', 'L', 'W']); // g f e d c
    expect(r.recent).toHaveLength(5);
    expect(r.lastResult).toBe('L');
    expect(r.wins).toBe(4);
    expect(r.losses).toBe(3);
  });

  it('ignores abandoned and in_progress attempts', () => {
    const r = summarizeRivalRecord(
      [att('a', 'abandoned', t(1)), att('b', 'in_progress', null), att('c', 'won', t(2))],
      'Dot',
    );
    expect(r).toMatchObject({ wins: 1, losses: 0, recent: ['W'] });
  });

  it('ignores other rivals, null/missing rivals, and non-match kinds', () => {
    const r = summarizeRivalRecord(
      [
        att('a', 'won', t(1), 'Pip'),
        att('b', 'won', t(2), null),
        att('c', 'won', t(3), 'Dot', { kind: 'lesson' }),
        att('d', 'lost', t(4), 'Dot', { detail: { rival: null } }),
        att('e', 'lost', t(5)),
      ],
      'Dot',
    );
    expect(r).toMatchObject({ wins: 0, losses: 1, recent: ['L'] });
  });

  it('counts replay attempts as real matches', () => {
    const r = summarizeRivalRecord([att('a', 'won', t(1), 'Dot', { detail: { rival: 'Dot', replay: true } })], 'Dot');
    expect(r.wins).toBe(1);
  });

  it('falls back to startedAt when endedAt is missing, and sorts invalid timestamps oldest', () => {
    const r = summarizeRivalRecord(
      [
        att('a', 'won', null, 'Dot', { startedAt: t(9) }), // no endedAt -> uses startedAt (newest)
        att('b', 'lost', 'garbage', 'Dot', { startedAt: 'also-garbage' }), // oldest
        att('c', 'lost', t(4)),
      ],
      'Dot',
    );
    expect(r.recent).toEqual(['W', 'L', 'L']);
    expect(r.wins).toBe(1);
    expect(r.losses).toBe(2);
  });

  it('breaks timestamp ties deterministically by attemptId', () => {
    const a = [att('a', 'won', t(1)), att('b', 'lost', t(1))];
    expect(summarizeRivalRecord(a, 'Dot').recent).toEqual(summarizeRivalRecord([...a].reverse(), 'Dot').recent);
  });

  it('skips malformed entries instead of throwing', () => {
    const bad = [null, undefined, 42, 'x', {}, { kind: 'match', outcome: 'won' }, { kind: 'match', outcome: 'won', detail: null }] as unknown as JourneyAttempt[];
    const r = summarizeRivalRecord([...bad, att('ok', 'won', t(1))], 'Dot');
    expect(r).toMatchObject({ wins: 1, losses: 0 });
  });

  it("never matches rivals case-insensitively ('dot' vs 'Dot')", () => {
    const attempts = [att('a', 'won', t(1), 'Dot')];
    expect(summarizeRivalRecord(attempts, 'dot').wins).toBe(0);
    expect(summarizeRivalRecord(attempts, 'Dot').wins).toBe(1);
  });

  it('models no draws: wins + losses equals the counted matches', () => {
    const r = summarizeRivalRecord(
      [att('a', 'won', t(1)), att('b', 'lost', t(2)), att('c', 'abandoned', t(3)), att('d', 'won', t(4))],
      'Dot',
    );
    expect(Object.keys(r).sort()).toEqual(['lastResult', 'losses', 'nodeLastResult', 'recent', 'rival', 'wins']);
    expect(r.wins + r.losses).toBe(3);
  });
});

describe('loadRivalRecord persistence', () => {
  async function seed(): Promise<void> {
    vi.useFakeTimers();
    const { startJourneyAttempt, settleJourneyAttempt } = await import('./journeyAttempts');
    const plan: [string, 'won' | 'lost' | 'abandoned'][] = [['Dot', 'won'], ['Dot', 'lost'], ['Pip', 'won'], ['Dot', 'won'], ['Dot', 'abandoned']];
    plan.forEach(([rival, outcome], i) => {
      vi.setSystemTime(new Date(`2026-03-01T12:0${i}:00.000Z`));
      const a = startJourneyAttempt({ nodeId: 'ch1-n02', kind: 'match', detail: { rival } });
      vi.setSystemTime(new Date(`2026-03-01T12:0${i}:30.000Z`));
      settleJourneyAttempt(a.attemptId, outcome);
    });
    const open = startJourneyAttempt({ nodeId: 'ch1-n02', kind: 'match', detail: { rival: 'Dot' } });
    expect(open.outcome).toBe('in_progress');
    vi.useRealTimers();
  }

  it('survives a simulated reload with an identical record', async () => {
    await seed();
    const before = loadRivalRecord('Dot');
    expect(before).toMatchObject({ wins: 2, losses: 1, recent: ['W', 'L', 'W'], lastResult: 'W' });

    vi.resetModules();
    const reloaded = await import('./journeyRivalRecord');
    expect(reloaded.loadRivalRecord('Dot')).toEqual(before);
    expect(reloaded.loadRivalRecord('Pip')).toMatchObject({ wins: 1, losses: 0 });
  });

  it('isolates guest and signed-in scopes, across a reload too', async () => {
    await seed();
    setJourneyStorageUser('user-1');
    expect(loadRivalRecord('Dot')).toMatchObject({ wins: 0, losses: 0, recent: [], lastResult: null, nodeLastResult: null });

    vi.resetModules();
    const scope = await import('./journeyStorageScope');
    const reloaded = await import('./journeyRivalRecord');
    expect(reloaded.loadRivalRecord('Dot').wins).toBe(2); // fresh module state is guest
    scope.setJourneyStorageUser('user-1');
    expect(reloaded.loadRivalRecord('Dot').wins).toBe(0);
    scope.setJourneyStorageUser(null);
  });

  it('returns an empty record instead of throwing when storage fails', () => {
    const spy = vi.spyOn(Storage.prototype, 'key').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      expect(loadRivalRecord('Dot')).toEqual({ rival: 'Dot', wins: 0, losses: 0, recent: [], lastResult: null, nodeLastResult: null });
    } finally {
      spy.mockRestore();
    }
  });
});

describe('nodeLastResult (a rival spans stages)', () => {
  const marlow = [
    att('a', 'won', t(1), 'Marlow', { nodeId: 'ch1-n04' }),
    att('b', 'lost', t(2), 'Marlow', { nodeId: 'ch1-n12' }),
  ];
  it('reports the newest result on the asked node only, while totals span both stages', () => {
    const open = summarizeRivalRecord(marlow, 'Marlow', 'ch1-n04');
    expect(open.nodeLastResult).toBe('W');
    expect(open.lastResult).toBe('L');
    expect(open.wins + open.losses).toBe(2);
    expect(summarizeRivalRecord(marlow, 'Marlow', 'ch1-n12').nodeLastResult).toBe('L');
  });
  it('is null without a node, or with no finished match on that node', () => {
    expect(summarizeRivalRecord(marlow, 'Marlow').nodeLastResult).toBeNull();
    expect(summarizeRivalRecord(marlow, 'Marlow', 'ch1-n99').nodeLastResult).toBeNull();
  });
  it('ignores abandoned attempts on the node', () => {
    const rows = [att('c', 'lost', t(3), 'Marlow', { nodeId: 'ch1-n04' }), att('d', 'abandoned', t(4), 'Marlow', { nodeId: 'ch1-n04' })];
    expect(summarizeRivalRecord(rows, 'Marlow', 'ch1-n04').nodeLastResult).toBe('L');
  });
});

