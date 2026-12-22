import { describe, expect, it } from 'vitest';
import { toPlayerPayload } from './playerPayload.ts';
import { reviewContentDigest, validateGradedPosition } from './positionReviewGate.ts';
import { validateGradedPositionCore, type GateDependencies, type GradedPositionRecord } from './positionReviewGate.internal.ts';
import { OBJECTION_ID_PATTERN, appendReviewEvent, evaluateStanding, parseStrictTimestamp, verifyReviewHistory, type NewReviewEvent, type ReviewEvent, type TrustedHeadLookup } from './reviewHistory.ts';
import { lookupTrustedHead } from './trustedHistoryHead.ts';
import { NOW, REG, headOf, depsFor, draft, event, approved, codes } from './phase26TestKit.ts';


describe('M3: objection identity', () => {
  const record = draft();
  const digest = reviewContentDigest(record);
  const review = (n: number, objections: Array<{ objectionId: string; text: string }>, reviewerId = 'reviewer-b'): Extract<NewReviewEvent, { type: 'review' }> => ({ type: 'review', eventId: `obj-evt-${n}`, reviewerId, recordedAt: '2026-11-02T12:00:00Z', contentDigest: digest, outcome: 'approved', independentOfAuthor: true, objections });
  const resolve = (n: number, objectionRef: string, reviewerId = 'reviewer-b'): NewReviewEvent => ({ type: 'objection_resolution', eventId: `obj-res-${n}`, reviewerId, recordedAt: '2026-11-02T13:00:00Z', contentDigest: digest, objectionRef, resolution: 'handled' });
  const build = (...inputs: NewReviewEvent[]) => inputs.reduce<ReviewEvent[]>((h, input) => appendReviewEvent(h, input), []);
  const failureCodes = (h: unknown) => verifyReviewHistory(h, { now: NOW, trustedHead: headOf(h) }).map((f) => f.code);
  const open = (h: ReviewEvent[]) => evaluateStanding(h, { authorId: 'author-a', currentDigest: digest, isRegistered: (id) => REG.has(id) }).filter((f) => f.code === 'UNRESOLVED_OBJECTION').map((f) => f.detail);

  it('two identical objection ids in one event are rejected with a useful error', () => {
    const h = build(review(1, [{ objectionId: 'o', text: 'first' }, { objectionId: 'o', text: 'second' }]));
    expect(failureCodes(h)).toEqual(['HISTORY_OBJECTION_DUPLICATE']);
    const detail = verifyReviewHistory(h, { now: NOW, trustedHead: headOf(h) })[0].detail;
    expect(detail).toContain('"o"');
    expect(detail).toContain('twice');
  });

  it('through the gate, the Phase 2.5 duplicate-objection history no longer approves', () => {
    const base = approved(record);
    const dup = appendReviewEvent([], { ...review(2, [{ objectionId: 'o', text: 'first' }, { objectionId: 'o', text: 'second' }]), contentDigest: reviewContentDigest(base) });
    const resolved = appendReviewEvent(dup, { ...resolve(2, 'obj-evt-2/o'), contentDigest: reviewContentDigest(base) });
    const bad = { ...base, reviewHistory: resolved };
    expect(validateGradedPositionCore(bad, depsFor(bad)).ok).toBe(false);
    expect(codes(bad)).toContain('HISTORY_INVALID');
  });

  it('the same objection id in different events is fine, because the reference includes the event id', () => {
    const h = build(review(3, [{ objectionId: 'o', text: 'one' }]), review(4, [{ objectionId: 'o', text: 'two' }]));
    expect(failureCodes(h)).toEqual([]);
    expect(open(h)).toHaveLength(2);
  });

  it('a slash cannot be moved to make two references collide', () => {
    expect(OBJECTION_ID_PATTERN.test('b/c')).toBe(false);
    const h = build(review(5, [{ objectionId: 'b/c', text: 'x' }]));
    expect(failureCodes(h)).toEqual(['HISTORY_OBJECTION_INVALID']);
    // event ids cannot contain '/' either, so `${eventId}/${objectionId}` has exactly one reading
    const slashed = build({ ...review(6, []), eventId: 'evt/alpha' });
    expect(failureCodes(slashed)).toContain('HISTORY_EVENT_ID_INVALID');
  });

  it('resolving one objection leaves the other open', () => {
    const h = build(review(8, [{ objectionId: 'first', text: 'A' }, { objectionId: 'second', text: 'B' }]), resolve(8, 'obj-evt-8/first'));
    expect(failureCodes(h)).toEqual([]);
    expect(open(h)).toEqual(['obj-evt-8/second: B']);
  });

  it('resolution by a different reviewer is rejected, and the objection stays open', () => {
    const h = build(review(9, [{ objectionId: 'o1', text: 'A' }]), resolve(9, 'obj-evt-9/o1', 'reviewer-c'));
    expect(failureCodes(h)).toContain('HISTORY_RESOLUTION_BY_OTHER_REVIEWER');
  });

  it('repeated resolution of the same objection is rejected', () => {
    const h = build(review(10, [{ objectionId: 'o1', text: 'A' }]), resolve(10, 'obj-evt-10/o1'), resolve(11, 'obj-evt-10/o1'));
    expect(failureCodes(h)).toEqual(['HISTORY_RESOLUTION_REPEATED']);
  });

  it('one resolution names exactly one objection: a malformed or missing reference resolves nothing', () => {
    for (const ref of ['obj-evt-12', 'obj-evt-12/', '/o1', 'obj-evt-12/o1/extra', 'obj-evt-12/O1', 'nope/o1']) {
      const h = build(review(12, [{ objectionId: 'o1', text: 'A' }]), resolve(12, ref));
      expect(failureCodes(h)).toContain('HISTORY_RESOLUTION_TARGET_MISSING');
    }
  });

  it('a resolution cannot precede the objection it resolves', () => {
    const h = build(resolve(13, 'obj-evt-13/o1'), review(13, [{ objectionId: 'o1', text: 'A' }]));
    expect(failureCodes(h)).toContain('HISTORY_RESOLUTION_TARGET_MISSING');
  });

  it.each<[string, unknown]>([
    ['not an object', 'string'],
    ['null', null],
    ['an extra key', { objectionId: 'o1', text: 'x', severity: 'high' }],
    ['a missing text', { objectionId: 'o1' }],
    ['an empty text', { objectionId: 'o1', text: '   ' }],
    ['a numeric id', { objectionId: 1, text: 'x' }],
    ['an empty id', { objectionId: '', text: 'x' }],
    ['an upper-case id', { objectionId: 'O1', text: 'x' }],
    ['an over-long id', { objectionId: 'a'.repeat(65), text: 'x' }],
  ])('a malformed objection record (%s) is rejected', (_label, bad) => {
    const h = build(review(14, []));
    const tampered = [{ ...h[0], objections: [bad] }] as unknown[];
    // an edited event also breaks its hash; rebuild it so only the objection shape is wrong
    const direct = appendReviewEvent([], { ...review(15, []), objections: [bad] } as unknown as NewReviewEvent);
    expect(failureCodes(direct)).toContain('HISTORY_OBJECTION_INVALID');
    expect(failureCodes(tampered)).not.toEqual([]);
  });

  it('a rejection and its objection persist after content edits, as before', () => {
    const h = build({ ...review(16, [{ objectionId: 'o1', text: 'wrong tile' }]), outcome: 'rejected' as const });
    const edited = evaluateStanding(h, { authorId: 'author-a', currentDigest: 'f'.repeat(64), isRegistered: (id) => REG.has(id) }).map((f) => f.code);
    expect(edited).toEqual(expect.arrayContaining(['REVIEW_NOT_APPROVED', 'UNRESOLVED_OBJECTION']));
  });
});

describe('L3: strict timestamps', () => {
  it.each(['2026-11-02T12:00:00Z', '2026-11-02T12:00:00.5Z', '2026-11-02T12:00:00.123Z', '2026-11-02T12:00:00+00:00', '2026-11-02T12:00:00+05:30', '2026-11-02T12:00:00-08:00', '2024-02-29T00:00:00Z', '2026-12-31T23:59:59Z'])('accepts %s', (value) => {
    expect(parseStrictTimestamp(value)).toBe(Date.parse(value));
  });
  it('offsets are compared as instants', () => {
    expect(parseStrictTimestamp('2026-11-02T12:00:00+02:00')).toBe(parseStrictTimestamp('2026-11-02T10:00:00Z'));
  });
  it.each([
    '1', '2020', '2020-11', 'Jan 1 2020', '2026-11-02', '2026-11-02T12:00', '2026-11-02T12:00:00', '2026-11-02 12:00:00Z', '2026-11-02t12:00:00Z', '2026-11-02T12:00:00z',
    '2026-02-30T12:00:00Z', '2026-02-29T12:00:00Z', '2023-02-29T00:00:00Z', '2026-13-01T00:00:00Z', '2026-00-10T00:00:00Z', '2026-11-00T00:00:00Z', '2026-11-31T00:00:00Z',
    '2026-11-02T24:00:00Z', '2026-11-02T12:60:00Z', '2026-11-02T12:00:60Z', '2026-11-02T12:00:00+24:00', '2026-11-02T12:00:00+05:60', '2026-11-02T12:00:00+0530', '2026-11-02T12:00:00+05',
    '2026-11-02T12:00:00.Z', '2026-11-02T12:00:00.1234Z', ' 2026-11-02T12:00:00Z', '2026-11-02T12:00:00Z ', '+002026-11-02T12:00:00Z', '２０２６-11-02T12:00:00Z', '', 'yesterday', 'NaN', '2026-11-02T12:00:00Z\n',
  ])('rejects %j', (value) => {
    expect(parseStrictTimestamp(value)).toBeNull();
  });
  it.each([undefined, null, 0, 1_700_000_000_000, true, {}, [], new Date()])('rejects the non-string %j', (value) => {
    expect(parseStrictTimestamp(value)).toBeNull();
  });
  it('the history rejects an ambiguous timestamp without repairing it', () => {
    for (const recordedAt of ['1', '2020', 'Jan 1 2020']) {
      const h = appendReviewEvent([], { type: 'review', eventId: 'ts-evt-001', reviewerId: 'reviewer-b', recordedAt, contentDigest: 'a'.repeat(64), outcome: 'approved', independentOfAuthor: true });
      expect(verifyReviewHistory(h, { now: NOW, trustedHead: headOf(h) }).map((f) => f.code)).toEqual(['HISTORY_TIME_INVALID']);
      expect(h[0].recordedAt).toBe(recordedAt);
    }
  });
  it('future and out-of-order timestamps still fail, using the offset-aware instant', () => {
    const second = (recordedAt: string): NewReviewEvent => ({ type: 'review', eventId: 'ts-evt-002', reviewerId: 'reviewer-b', recordedAt, contentDigest: 'a'.repeat(64), outcome: 'approved', independentOfAuthor: true });
    const first = appendReviewEvent([], { ...second('2026-11-02T12:00:00Z'), eventId: 'ts-evt-001' });
    const earlier = appendReviewEvent(first, second('2026-11-02T13:00:00+02:00')); // 11:00Z, before 12:00Z
    expect(verifyReviewHistory(earlier, { now: NOW, trustedHead: headOf(earlier) }).map((f) => f.code)).toEqual(['HISTORY_TIME_INVALID']);
    const future = appendReviewEvent([], { ...second('2027-01-01T00:00:00Z'), eventId: 'ts-evt-003' });
    expect(verifyReviewHistory(future, { now: NOW, trustedHead: headOf(future) }).map((f) => f.code)).toEqual(['HISTORY_TIME_INVALID']);
  });
  it('the event hash is over the exact string, so it is deterministic', () => {
    const a = appendReviewEvent([], { type: 'review', eventId: 'ts-evt-004', reviewerId: 'reviewer-b', recordedAt: '2026-11-02T12:00:00Z', contentDigest: 'a'.repeat(64), outcome: 'approved', independentOfAuthor: true });
    const b = appendReviewEvent([], { type: 'review', eventId: 'ts-evt-004', reviewerId: 'reviewer-b', recordedAt: '2026-11-02T12:00:00Z', contentDigest: 'a'.repeat(64), outcome: 'approved', independentOfAuthor: true });
    const c = appendReviewEvent([], { type: 'review', eventId: 'ts-evt-004', reviewerId: 'reviewer-b', recordedAt: '2026-11-02T12:00:00+00:00', contentDigest: 'a'.repeat(64), outcome: 'approved', independentOfAuthor: true });
    expect(a[0].eventHash).toBe(b[0].eventHash);
    expect(a[0].eventHash).not.toBe(c[0].eventHash);
  });
});

describe('M2: the trusted history head cannot be skipped', () => {
  const two = (): GradedPositionRecord => {
    const base = draft();
    const first = approved(base);
    return { ...first, reviewHistory: appendReviewEvent(first.reviewHistory, event('reviewer-c', base)) };
  };
  const gate = (record: GradedPositionRecord, head: TrustedHeadLookup | (() => TrustedHeadLookup)) =>
    validateGradedPositionCore(record, depsFor(record, { lookupTrustedHead: typeof head === 'function' ? head : () => head }));
  const detailOf = (record: GradedPositionRecord, head: TrustedHeadLookup | (() => TrustedHeadLookup)) => gate(record, head).failures.map((f) => f.detail).join(' | ');

  it('control: a record that ends at the trusted head is approved', () => {
    const record = two();
    expect(gate(record, headOf(record.reviewHistory)).ok).toBe(true);
  });

  it('an unavailable head always fails, with the reason', () => {
    const record = two();
    const result = gate(record, { status: 'unavailable', reason: 'store timeout' });
    expect(result.ok).toBe(false);
    expect(detailOf(record, { status: 'unavailable', reason: 'store timeout' })).toContain('HISTORY_HEAD_UNAVAILABLE');
    expect(detailOf(record, { status: 'unavailable', reason: 'store timeout' })).toContain('store timeout');
  });

  it('a lookup that throws is treated as unavailable, never as "no check"', () => {
    const record = two();
    const result = gate(record, () => { throw new Error('connection reset'); });
    expect(result.ok).toBe(false);
    expect(result.internalError).toBeUndefined();
    expect(detailOf(record, () => { throw new Error('connection reset'); })).toContain('HISTORY_HEAD_UNAVAILABLE');
  });

  it.each<[string, unknown]>([['undefined', undefined], ['null', null], ['an unknown status', { status: 'trust-me' }], ['a string', 'head']])('a missing or malformed lookup answer (%s) fails', (_label, answer) => {
    const record = two();
    expect(gate(record, () => answer as TrustedHeadLookup).ok).toBe(false);
    expect(verifyReviewHistory(record.reviewHistory, { now: NOW, trustedHead: answer as TrustedHeadLookup }).map((f) => f.code)).toEqual(['HISTORY_HEAD_UNAVAILABLE']);
    expect(verifyReviewHistory(record.reviewHistory, { now: NOW } as unknown as { now: Date; trustedHead: TrustedHeadLookup }).map((f) => f.code)).toEqual(['HISTORY_HEAD_UNAVAILABLE']);
  });

  it('GateDependencies has no optional head: omitting the lookup fails closed, as a bug, not as approval', () => {
    const record = two();
    const deps = { now: NOW, isRegistered: (id: string) => REG.has(id) } as unknown as GateDependencies;
    const result = validateGradedPositionCore(record, deps);
    expect(result.ok).toBe(false);
  });

  it('a truncated tail is detected against the trusted head', () => {
    const record = two();
    const truncated = { ...record, reviewHistory: record.reviewHistory.slice(0, 1) };
    expect(codes(truncated)).not.toContain('HISTORY_INVALID'); // unanchored, it looks fine
    expect(gate(truncated, headOf(record.reviewHistory)).ok).toBe(false);
    expect(detailOf(truncated, headOf(record.reviewHistory))).toContain('HISTORY_HEAD_MISMATCH');
  });

  it('events beyond the trusted head (an uncommitted or forged tail) never count', () => {
    const record = two();
    const behind = headOf(record.reviewHistory.slice(0, 1));
    expect(detailOf(record, behind)).toContain('beyond the trusted head');
  });

  it('a fully rebuilt, internally consistent forged chain is detected against the trusted head', () => {
    const record = two();
    const base = draft();
    const forged = { ...record, reviewHistory: appendReviewEvent([], { ...event('reviewer-b', base), eventId: 'forged-0001' }) };
    expect(codes(forged)).toEqual([]); // unanchored it is a perfectly valid, approved history
    expect(gate(forged, headOf(record.reviewHistory)).ok).toBe(false);
  });

  it('replacing the last event with another that has the same sequence is detected', () => {
    const record = two();
    const base = draft();
    const swapped = { ...record, reviewHistory: appendReviewEvent(record.reviewHistory.slice(0, 1), { ...event('reviewer-c', base), eventId: 'swapped-0001' }) };
    expect(gate(swapped, headOf(record.reviewHistory)).ok).toBe(false);
  });

  it('the store saying "empty" matches only an empty history', () => {
    const record = two();
    expect(gate(record, { status: 'empty' }).ok).toBe(false);
    expect(detailOf(record, { status: 'empty' })).toContain('no events');
    const none = draft();
    expect(verifyReviewHistory(none.reviewHistory, { now: NOW, trustedHead: { status: 'empty' } })).toEqual([]);
  });

  it('a nonsense head (sequence 0, negative, fractional, past the end) matches nothing', () => {
    const record = two();
    const last = record.reviewHistory[1].eventHash;
    for (const sequence of [0, -1, 1.5, 3, 99]) expect(gate(record, { status: 'head', sequence, eventHash: last }).ok).toBe(false);
  });

  describe('the production path', () => {
    it('lookupTrustedHead answers unavailable for every position, and takes no input from anyone', () => {
      expect(lookupTrustedHead('s667i12').status).toBe('unavailable');
      expect(lookupTrustedHead('').status).toBe('unavailable');
      expect(lookupTrustedHead.length).toBe(1);
    });
    it('the production gate cannot approve even a record that is otherwise perfect, and says why', () => {
      const record = approved();
      const result = validateGradedPosition(record);
      expect(result.ok).toBe(false);
      expect(result.failures.map((f) => f.detail).join(' ')).toContain('HISTORY_HEAD_UNAVAILABLE');
    });
    it('the public gate has one parameter: there is no argument through which a head can be passed', () => {
      expect(validateGradedPosition.length).toBe(1);
      const record = two();
      const attempt = (validateGradedPosition as (...a: unknown[]) => { ok: boolean })(record, { lookupTrustedHead: () => headOf(record.reviewHistory), trustedHead: headOf(record.reviewHistory), expectedHead: headOf(record.reviewHistory) });
      expect(attempt.ok).toBe(false);
    });
    it('toPlayerPayload cannot produce a payload, because the gate cannot approve', () => {
      expect(toPlayerPayload(approved()).ok).toBe(false);
    });
    const sources = import.meta.glob('/src/journey/canonical/trustedHistoryHead.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    it('trustedHistoryHead exposes a lookup only: no setter, no store, no cache', () => {
      const text = Object.values(sources)[0];
      expect([...text.matchAll(/^export (?:const|function|let|var|class) (\w+)/gm)].map((m) => m[1])).toEqual(['lookupTrustedHead']);
      expect(text).not.toMatch(/\bnew (Map|Set)\b|localStorage|sessionStorage|fetch\(/);
    });
  });
});
