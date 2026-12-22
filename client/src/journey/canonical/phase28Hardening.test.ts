import { describe, expect, it } from 'vitest';
import { checkCanonicalPositionCertificate } from './canonicalPosition.ts';
import { approved, cert, codes, depsFor, draft } from './phase26TestKit.ts';
import { reviewContentDigest } from './positionReviewGate.ts';
import { tileMentions, validateAndSnapshot, validateGradedPositionCore, type GradedPositionRecord } from './positionReviewGate.internal.ts';
import { MAX_REVIEW_HISTORY_EVENTS, appendReviewEvent, parseTrustedHead, verifyReviewHistory, type NewReviewEvent, type ReviewEvent } from './reviewHistory.ts';
import { SNAPSHOT_LIMITS, SnapshotRejected, snapshotUntrusted } from './safeSnapshot.ts';

const NOW = new Date('2026-12-01T00:00:00Z');
const HASH = 'b'.repeat(64);
const decision = (n: number, over: Partial<Extract<NewReviewEvent, { type: 'review' }>> = {}): NewReviewEvent => ({
  type: 'review', eventId: `p28-${String(n).padStart(6, '0')}`, reviewerId: 'reviewer-b', recordedAt: '2026-11-02T12:00:00Z', contentDigest: HASH, outcome: 'changes_requested', independentOfAuthor: true, ...over,
});
const grow = (count: number, over: (n: number) => Partial<Extract<NewReviewEvent, { type: 'review' }>> = () => ({})): ReviewEvent[] => {
  let history: ReviewEvent[] = [];
  for (let i = 0; i < count; i += 1) history = appendReviewEvent(history, decision(i, over(i)));
  return history;
};
const headOf = (h: ReviewEvent[]) => (h.length === 0 ? ({ status: 'empty' } as const) : ({ status: 'head', sequence: h.length, eventHash: h[h.length - 1].eventHash } as const));

describe('F1: the record is the position its certificate certifies', () => {
  const relabel = (record: GradedPositionRecord, id: unknown, certId: unknown = id) => {
    const copy = structuredClone(record) as unknown as Record<string, any>;
    copy.positionId = id;
    copy.certificate.positionId = certId;
    return copy;
  };

  it('the matching identity passes', () => {
    const record = approved();
    expect(validateGradedPositionCore(record, depsFor(record))).toEqual({ ok: true, failures: [] });
    expect(record.positionId).toBe(record.certificate.positionId);
  });

  it.each<[string, unknown]>([['a different valid id', 's553i6'], ['a made-up id', 'some-other-position'], ['a case change', 'S667I12'], ['a trailing space', 's667i12 '], ['an empty string', ''], ['a number', 5], ['null', null]])('record.positionId = %s is POSITION_ID_MISMATCH', (_label, id) => {
    const record = structuredClone(approved()) as unknown as Record<string, any>;
    record.positionId = id;
    const result = validateGradedPositionCore(record, depsFor(record));
    expect(result.ok).toBe(false);
    expect(result.failures.map((f) => f.code)).toEqual(typeof id === 'string' && id.length > 0 ? ['POSITION_ID_MISMATCH'] : expect.arrayContaining([expect.stringMatching(/POSITION_ID_MISMATCH|RECORD_MALFORMED/)]));
  });

  it('a missing or non-string certificate id is a mismatch, not a crash', () => {
    for (const certId of [undefined, null, 7, ['s667i12'], { id: 's667i12' }]) {
      const record = structuredClone(approved()) as unknown as Record<string, any>;
      if (certId === undefined) delete record.certificate.positionId;
      else record.certificate.positionId = certId;
      const result = validateGradedPositionCore(record, depsFor(record));
      expect(result.failures.map((f) => f.code)).toEqual(['POSITION_ID_MISMATCH']);
      expect(result.internalError).toBeUndefined();
    }
  });

  it('a malformed id that matches on both sides is still rejected, by the certificate checker', () => {
    for (const id of ['bad id!', '', 'x'.repeat(65), '../s667i12']) {
      const record = relabel(approved(), id);
      const result = validateGradedPositionCore(record, depsFor(record));
      expect(result.ok).toBe(false);
      expect(result.failures.map((f) => f.code)).not.toContain('POSITION_ID_MISMATCH');
    }
  });

  it('the identity is compared BEFORE the trusted-head lookup, and the lookup receives the certified id', () => {
    const record = structuredClone(approved()) as unknown as Record<string, any>;
    record.positionId = 'some-other-position';
    let lookups = 0;
    validateGradedPositionCore(record, depsFor(record, { lookupTrustedHead: () => { lookups += 1; return { status: 'empty' }; } }));
    expect(lookups).toBe(0);
    const good = approved();
    const asked: string[] = [];
    validateGradedPositionCore(good, depsFor(good, { lookupTrustedHead: (id) => { asked.push(id); return { status: 'empty' }; } }));
    expect(asked).toEqual([good.certificate.positionId]);
  });

  it('one certificate cannot be served under a second position id: an approval of one id is stale for the other', () => {
    const first = approved();
    const second = relabel(first, 's667i12-copy') as GradedPositionRecord; // same content, relabelled, old history carried over
    expect(reviewContentDigest(second)).not.toBe(reviewContentDigest(first));
    expect(codes(second)).toEqual(expect.arrayContaining(['REVIEW_STALE', 'NO_INDEPENDENT_APPROVAL']));
    // and relabelling only the record (not the certificate) is the mismatch
    const half = structuredClone(first) as unknown as Record<string, any>;
    half.positionId = 's667i12-copy';
    expect(codes(half)).toEqual(['POSITION_ID_MISMATCH']);
  });

  it('the payload carries the certified id', () => {
    const record = approved();
    const { snapshot } = validateAndSnapshot(record, depsFor(record));
    expect(snapshot!.positionId).toBe(snapshot!.certificate.positionId);
    expect(checkCanonicalPositionCertificate(cert()).ok).toBe(true);
  });
});

describe('F3: object keys are bounded and counted', () => {
  const keyed = (length: number) => ({ [`${'k'.repeat(length - 1)}x`]: 1 });
  it(`a key of exactly ${SNAPSHOT_LIMITS.maxKeyLength} characters is accepted; one more is rejected`, () => {
    expect(() => snapshotUntrusted(keyed(SNAPSHOT_LIMITS.maxKeyLength))).not.toThrow();
    expect(() => snapshotUntrusted(keyed(SNAPSHOT_LIMITS.maxKeyLength + 1))).toThrow(SnapshotRejected);
  });
  it('a huge key is refused before its value is read or copied', () => {
    let valueReads = 0;
    const o = {} as Record<string, unknown>;
    Object.defineProperty(o, 'k'.repeat(50_000_000), { enumerable: true, get() { valueReads += 1; return 1; } });
    const started = performance.now();
    expect(() => snapshotUntrusted(o)).toThrow(/object key is 50000000 characters long/);
    expect(valueReads).toBe(0);
    expect(performance.now() - started).toBeLessThan(500);
  });
  it('key text counts toward the total: the budget is shared with values', () => {
    const limits = { ...SNAPSHOT_LIMITS, maxTotalStringChars: 100, maxKeyLength: 10 };
    const nine = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`key-${i}-----`.slice(0, 10), '']));
    expect(Object.keys(nine)).toHaveLength(10);
    expect(() => snapshotUntrusted(nine, limits)).not.toThrow(); // exactly 100 characters of keys
    expect(() => snapshotUntrusted({ ...nine, extra: '' }, limits)).toThrow(/characters of text in total/);
    expect(() => snapshotUntrusted({ a: 'x'.repeat(96), bb: '', cc: '' }, limits)).toThrow(/characters of text in total/);
  });
  it('the same limit applies at every depth', () => {
    const deep = { a: { b: [{ c: keyed(SNAPSHOT_LIMITS.maxKeyLength + 1) }] } };
    expect(() => snapshotUntrusted(deep)).toThrow(/object key/);
  });
  it('every real fixture key and the whole fixture set are far inside the limit', () => {
    const longest = (value: unknown, seen = 0): number => {
      if (Array.isArray(value)) return value.reduce((m: number, v) => Math.max(m, longest(v)), seen);
      if (value && typeof value === 'object') return Object.entries(value).reduce((m, [k, v]) => Math.max(m, k.length, longest(v)), seen);
      return seen;
    };
    for (const id of ['s667i12', 's553i6', 's658i6', 's23i6', 's230i6', 's118i3', 's152i3']) {
      const record = draft({ id });
      expect(longest(record)).toBeLessThan(SNAPSHOT_LIMITS.maxKeyLength / 3);
      expect(() => snapshotUntrusted(record)).not.toThrow();
    }
  });
  it('through the gate, a huge-key record is a structured rejection', () => {
    const record = { ...approved(), [`x${'k'.repeat(10_000)}`]: 1 };
    const result = validateGradedPositionCore(record, depsFor(record));
    expect(result.failures.map((f) => f.code)).toEqual(['RECORD_MALFORMED']);
    expect(result.failures[0].detail).toContain('object key');
  });
});

describe('F4: the history limit is the limit that actually binds', () => {
  it(`${MAX_REVIEW_HISTORY_EVENTS} events succeed end to end through the core`, () => {
    const record = draft();
    const long = { ...record, reviewHistory: grow(MAX_REVIEW_HISTORY_EVENTS) };
    const result = validateGradedPositionCore(long, depsFor(long));
    expect(result.failures.map((f) => f.code)).not.toContain('RECORD_MALFORMED'); // not rejected as too large
    expect(result.failures.map((f) => f.code)).not.toContain('HISTORY_INVALID');
    expect(verifyReviewHistory(long.reviewHistory, { now: NOW, trustedHead: headOf(long.reviewHistory) })).toEqual([]);
  });
  it('the 1,001st event is refused by appendReviewEvent with a clear error', () => {
    const full = grow(MAX_REVIEW_HISTORY_EVENTS);
    expect(() => appendReviewEvent(full, decision(5_000))).toThrow(/HISTORY_TOO_LONG.*at most 1000/);
  });
  it('a history of 1,001 events is HISTORY_TOO_LONG in the verifier and in the gate (and nothing else is reported first)', () => {
    const over = [...grow(MAX_REVIEW_HISTORY_EVENTS), grow(MAX_REVIEW_HISTORY_EVENTS + 0)[0]] as ReviewEvent[];
    expect(verifyReviewHistory(over, { now: NOW, trustedHead: { status: 'empty' } })).toEqual([{ code: 'HISTORY_TOO_LONG', detail: expect.stringContaining('1001 events') }]);
    const record = { ...draft(), reviewHistory: over };
    const result = validateGradedPositionCore(record, depsFor(record));
    expect(result.ok).toBe(false);
    expect(result.failures.map((f) => f.detail).join(' ')).toContain('HISTORY_TOO_LONG');
  });
  it('the text budget binds first for events with long notes: a clear, structured rejection', () => {
    const note = 'n'.repeat(15_000);
    const heavy = grow(200, () => ({ note }));
    expect(heavy.length).toBeLessThan(MAX_REVIEW_HISTORY_EVENTS);
    const record = { ...draft(), reviewHistory: heavy };
    const result = validateGradedPositionCore(record, depsFor(record));
    expect(result.failures.map((f) => f.code)).toEqual(['RECORD_MALFORMED']);
    expect(result.failures[0].detail).toContain('characters of text in total');
  });
  it('a typical event is small enough that the count cap binds, not the text budget', () => {
    const history = grow(MAX_REVIEW_HISTORY_EVENTS);
    const chars = JSON.stringify(history).length;
    expect(chars).toBeLessThan(SNAPSHOT_LIMITS.maxTotalStringChars / 2);
  });
  it('the array limit is not the effective history limit (documented)', () => {
    expect(MAX_REVIEW_HISTORY_EVENTS).toBeLessThan(SNAPSHOT_LIMITS.maxArrayLength);
  });
});

describe('F5: tile lint additions', () => {
  it.each<[string, string[]]>([
    ['3  -  4', ['3-4']], ['3   |   4', ['3-4']], ['3 /  4', ['3-4']], ['3  :  4', ['3-4']],
    ['3‐4', ['3-4']], ['3‑4', ['3-4']], ['3—4', ['3-4']], ['3−4', ['3-4']], ['3–4', ['3-4']], ['3― 4', ['3-4']],
    ['three‐four', ['3-4']], ['three‑four', ['3-4']], ['three–four', ['3-4']], ['Three—Four', ['3-4']], ['six−2', []],
    ['six - six', ['6-6']], ['six  -  six', ['6-6']], ['Blank - Six', ['0-6']],
    ['double-6', ['6-6']], ['double 6', ['6-6']], ['Double  3', ['3-3']], ['double‑5', ['5-5']], ['double-six', ['6-6']],
    ['tile 3, 4', ['3-4']], ['the tile 3 x 4', ['3-4']], ['tile 3 to 4', ['3-4']], ['a 3, 4 tile', ['3-4']], ['the 3 x 4 domino', ['3-4']], ['a 5 to 6 domino', ['5-6']], ['Dominoes 1, 2', ['1-2']],
  ])('finds %j', (text, expected) => {
    expect(tileMentions(text).sort()).toEqual(expected);
  });
  it.each([
    'Tiles 3, 4 and 5.', 'tiles 3, 4, 5', 'tile 3, 4 or 6', 'You have 3, 4 points.', 'a 3x4 board', 'a 3 x 4 grid', '3 to 4 turns', 'between 3 and 4', 'In 3, 4 minutes', 'tile 7, 4', 'tile 3 to 40',
    'double 7', 'double sixty', 'doubled 6', 'triple 6', 'doubles 6', 'pages 10-14', 'Page 12-13', 'v2-3', 'a3-4', '3-4th', '2-3rd place',
    'six minus two', 'zero-sum', 'four-way', 'a two-way pass', 'one-six-two', 'ten-four', 'six-pack', 'double-click', 'double dutch',
    'At 12:30', 'On 1/2/2024', '3.5-4.5', '10-4', '1-4-5', '3-4-5', '1:30pm',
  ])('does not flag the unrelated %j', (text) => {
    expect(tileMentions(text)).toEqual([]);
  });
  it('documented ambiguity: ratios, scores, page ranges and numeric ranges ARE flagged (errs toward flagging)', () => {
    for (const text of ['a ratio of 1:2', 'it ended 3-4', 'see page 3-4', 'about 5-6 tiles']) expect(tileMentions(text), text).toHaveLength(1);
  });
  it('is not a boundary: space-separated words, "the six and the four" and descriptions are not found', () => {
    for (const text of ['six four', 'the six and the four', 'the heaviest tile', 'a three and a four']) expect(tileMentions(text), text).toEqual([]);
  });
  it('stays linear on adversarial input', () => {
    const started = performance.now();
    for (const s of ['1 - '.repeat(5_000), '1 '.repeat(10_000), 'double '.repeat(2_800), 'tile '.repeat(4_000), ' '.repeat(19_000) + '3 -', '1 , '.repeat(6_000), `tile ${'1 '.repeat(9_000)}`, 'six - '.repeat(3_000)]) tileMentions(s);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

describe('F7: appendReviewEvent copies its input before hashing it', () => {
  it('a getter that answers differently on a second read cannot make the stored event differ from its hash', () => {
    let reads = 0;
    const objections = [{ objectionId: 'o1', text: 'first' }];
    const evil = { ...decision(1) } as Record<string, unknown>;
    Object.defineProperty(evil, 'note', { enumerable: true, get: () => (reads += 1, `note-${reads}`) });
    Object.defineProperty(evil, 'objections', { enumerable: true, value: objections });
    const history = appendReviewEvent([], evil as unknown as NewReviewEvent);
    expect(reads).toBe(1);
    expect((history[0] as { note: string }).note).toBe('note-1');
    expect(verifyReviewHistory(history, { now: NOW, trustedHead: headOf(history) })).toEqual([]);
  });
  it('mutating the caller\'s objections after the append cannot change the stored event or break its hash', () => {
    const objections = [{ objectionId: 'o1', text: 'first' }];
    const history = appendReviewEvent([], decision(2, { objections }));
    objections[0].text = 'CHANGED';
    objections.push({ objectionId: 'o2', text: 'late' });
    expect((history[0] as { objections: unknown[] }).objections).toEqual([{ objectionId: 'o1', text: 'first' }]);
    expect(verifyReviewHistory(history, { now: NOW, trustedHead: headOf(history) })).toEqual([]);
  });
  it('the stored event is an ordinary mutable copy that shares nothing with the input', () => {
    const input = decision(3, { objections: [{ objectionId: 'o1', text: 'x' }] });
    const history = appendReviewEvent([], input);
    expect(history[0]).not.toBe(input);
    expect((history[0] as { objections: unknown[] }).objections).not.toBe((input as { objections: unknown[] }).objections);
    expect(Object.isFrozen(history[0])).toBe(false);
  });
  it('hostile or oversized input is rejected, not stored', () => {
    expect(() => appendReviewEvent([], { ...decision(4), note: 'x'.repeat(20_001) } as NewReviewEvent)).toThrow(SnapshotRejected);
    const cyclic: Record<string, unknown> = { ...decision(5) };
    cyclic.self = cyclic;
    expect(() => appendReviewEvent([], cyclic as unknown as NewReviewEvent)).toThrow(SnapshotRejected);
    expect(() => appendReviewEvent([], { ...decision(6), objections: [{ objectionId: 'o', text: () => 1 }] } as unknown as NewReviewEvent)).toThrow(SnapshotRejected);
  });
});

describe('F8: a trusted-head answer must match exactly', () => {
  const ok = { status: 'head', sequence: 1, eventHash: HASH };
  it.each<[string, unknown, string]>([
    ['the exact head shape', ok, 'head'],
    ['the exact empty shape', { status: 'empty' }, 'empty'],
    ['the exact unavailable shape', { status: 'unavailable', reason: 'timeout' }, 'unavailable'],
    ['an extra field on a head', { ...ok, zzz: 1 }, 'unavailable'],
    ['an extra field on empty', { status: 'empty', reason: 'x' }, 'unavailable'],
    ['a missing field', { status: 'head', sequence: 1 }, 'unavailable'],
    ['sequence 0', { ...ok, sequence: 0 }, 'unavailable'],
    ['a fractional sequence', { ...ok, sequence: 1.5 }, 'unavailable'],
    ['a string sequence', { ...ok, sequence: '1' }, 'unavailable'],
    ['an unsafe integer sequence', { ...ok, sequence: 2 ** 60 }, 'unavailable'],
    ['a short hash', { ...ok, eventHash: 'abc' }, 'unavailable'],
    ['an upper-case hash', { ...ok, eventHash: 'B'.repeat(64) }, 'unavailable'],
    ['a non-string hash', { ...ok, eventHash: { toString: () => HASH } }, 'unavailable'],
    ['a thenable carrying a valid head', { ...ok, then() {} }, 'unavailable'],
    ['a thenable with a data "then"', { ...ok, then: null }, 'unavailable'],
    ['a Promise', Promise.resolve(ok), 'unavailable'],
    ['an async function result', (async () => ok)(), 'unavailable'],
    ['a class instance', new (class Head { status = 'empty' })(), 'unavailable'],
    ['an array', [ok], 'unavailable'],
    ['null', null, 'unavailable'],
    ['undefined', undefined, 'unavailable'],
    ['a string', 'head', 'unavailable'],
    ['an unknown status', { status: 'trust-me' }, 'unavailable'],
    ['a getter that answers differently each time', Object.defineProperty({ status: 'head', sequence: 1 }, 'eventHash', { enumerable: true, get: (() => { let n = 0; return () => (n += 1) === 1 ? HASH : 'x'; })() }), 'head'],
    ['a throwing getter', Object.defineProperty({ status: 'empty' }, 'extra', { enumerable: true, get() { throw new Error('x'); } }), 'unavailable'],
    ['a throwing proxy', new Proxy({}, { ownKeys() { throw new Error('x'); } }), 'unavailable'],
  ])('%s', (_label, answer, expected) => {
    expect(parseTrustedHead(answer).status).toBe(expected);
  });
  it('a malformed answer fails verification as HISTORY_HEAD_UNAVAILABLE, even for a perfectly matching history', () => {
    const history = grow(1);
    const exact = { status: 'head', sequence: 1, eventHash: history[0].eventHash } as const;
    expect(verifyReviewHistory(history, { now: NOW, trustedHead: exact })).toEqual([]);
    for (const bad of [{ ...exact, zzz: 1 }, { ...exact, then() {} }, Promise.resolve(exact)]) {
      expect(verifyReviewHistory(history, { now: NOW, trustedHead: bad as never }).map((f) => f.code)).toEqual(['HISTORY_HEAD_UNAVAILABLE']);
    }
  });
});

describe('the trusted-history contract text', () => {
  const sources = import.meta.glob('/src/journey/canonical/trustedHistoryHead.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  const text = Object.values(sources)[0];
  it('requires one atomic transaction and carries no non-atomic fallback', () => {
    expect(text).toContain('ONE ATOMIC TRANSACTION');
    expect(text).toContain('compare-and-swap');
    expect(text).toContain('ROLLBACK the entire transaction');
    expect(text).not.toMatch(/insert the event, THEN swap|recovery job may|complete the swap/i);
  });
  it('states the constraints and the server-side requirements', () => {
    for (const phrase of ['UNIQUE (position_id, sequence)', 'UNIQUE (event_id)', 'no UPDATE and no DELETE', 'UNIQUE (position_id, request_id)', 'authenticated session', 'server-side position metadata', 'THE BROWSER IS NEVER THE TRUST ANCHOR', 'ASYNCHRONOUS API', 'SERVE-TIME CHECK']) expect(text, phrase).toContain(phrase);
  });
});
