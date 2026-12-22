import { describe, expect, it } from 'vitest';
import fixtures from './__fixtures__/phase21Certificates.json';
import type { CanonicalPositionCertificateV1 } from './canonicalPosition.ts';
import { stableStringify } from './canonicalPosition.ts';
import { draftGradedPosition } from './positionReviewGate.ts';
import { reviewContentDigest, validateGradedPositionCore, type GradedPositionRecord } from './positionReviewGate.internal.ts';
import { appendReviewEvent, evaluateStanding, verifyReviewHistory, type NewReviewEvent, type ReviewEvent, type TrustedHeadLookup } from './reviewHistory.ts';
import { sha256Hex } from './sha256.ts';

const NOW = new Date('2026-12-01T00:00:00Z');
const REG = new Set(['reviewer-b', 'reviewer-c']);
const DIGEST = 'a'.repeat(64);
let n = 0;
const at = (day: number) => `2026-11-${String(day).padStart(2, '0')}T10:00:00Z`;
const decision = (reviewerId: string, day: number, over: Partial<Extract<NewReviewEvent, { type: 'review' }>> = {}): NewReviewEvent => {
  n += 1;
  return { type: 'review', eventId: `evt-${String(n).padStart(6, '0')}`, reviewerId, recordedAt: at(day), contentDigest: DIGEST, outcome: 'approved', independentOfAuthor: true, ...over };
};
const build = (...inputs: NewReviewEvent[]): ReviewEvent[] => inputs.reduce<ReviewEvent[]>((history, input) => appendReviewEvent(history, input), []);
/** TEST-ONLY: the head a trusting store would report for this history. */
const headOf = (h: unknown): TrustedHeadLookup => {
  const last = Array.isArray(h) && h.length > 0 ? (h[h.length - 1] as { sequence?: unknown; eventHash?: unknown } | null) : null;
  return last && typeof last.sequence === 'number' && typeof last.eventHash === 'string' ? { status: 'head', sequence: last.sequence, eventHash: last.eventHash } : { status: 'empty' };
};
const verify = (h: unknown, expectedHead?: { sequence: number; eventHash: string }) =>
  verifyReviewHistory(h, { now: NOW, trustedHead: expectedHead ? { status: 'head', ...expectedHead } : headOf(h) }).map((f) => f.code);
const standing = (h: ReviewEvent[], digest = DIGEST) => evaluateStanding(h, { authorId: 'author-a', currentDigest: digest, isRegistered: (id) => REG.has(id) }).map((f) => f.code);

describe('F6: append-only review history', () => {
  it('records unique ids, canonical reviewers, strictly increasing sequence, digests and a chain', () => {
    const h = build(decision('reviewer-b', 1, { outcome: 'changes_requested' }), decision('reviewer-b', 2), decision('reviewer-c', 3));
    expect(h.map((e) => e.sequence)).toEqual([1, 2, 3]);
    expect(h[0].previousEventHash).toBeNull();
    expect(h[1].previousEventHash).toBe(h[0].eventHash);
    expect(new Set(h.map((e) => e.eventId)).size).toBe(3);
    expect(verify(h)).toEqual([]);
  });

  it('appending never changes earlier events', () => {
    const first = build(decision('reviewer-b', 1));
    const snapshot = JSON.stringify(first);
    const second = appendReviewEvent(first, decision('reviewer-c', 2));
    expect(JSON.stringify(first)).toBe(snapshot);
    expect(second).toHaveLength(2);
  });

  describe('integrity failures are reported, not hidden', () => {
    const three = () => build(decision('reviewer-b', 1, { outcome: 'rejected' }), decision('reviewer-c', 2), decision('reviewer-b', 3));
    it('removing an event from the middle', () => {
      const h = three();
      h.splice(1, 1);
      const found = verify(h);
      expect(found).toContain('HISTORY_SEQUENCE_BROKEN');
      expect(found).toContain('HISTORY_CHAIN_BROKEN');
    });
    it('removing the first event (a deleted rejection)', () => {
      const h = three();
      h.shift();
      expect(verify(h)).toEqual(expect.arrayContaining(['HISTORY_SEQUENCE_BROKEN', 'HISTORY_CHAIN_BROKEN']));
    });
    it('reordering events', () => {
      const h = three();
      [h[0], h[1]] = [h[1], h[0]];
      expect(verify(h)).toEqual(expect.arrayContaining(['HISTORY_SEQUENCE_BROKEN', 'HISTORY_CHAIN_BROKEN']));
    });
    it('editing a recorded decision (rejection turned into approval)', () => {
      const h: any = three();
      h[0].outcome = 'approved';
      expect(verify(h)).toContain('HISTORY_HASH_MISMATCH');
    });
    it('replacing the digest an approval was for', () => {
      const h: any = three();
      h[1].contentDigest = 'b'.repeat(64);
      expect(verify(h)).toContain('HISTORY_HASH_MISMATCH');
    });
    it('a duplicated event id', () => {
      const h = build(decision('reviewer-b', 1), { ...decision('reviewer-c', 2), eventId: 'evt-dupe01' });
      const again = appendReviewEvent(h, { ...decision('reviewer-b', 3), eventId: 'evt-dupe01' });
      expect(verify(again)).toContain('HISTORY_EVENT_ID_DUPLICATE');
    });
    it('a timestamp that goes backwards, or is in the future', () => {
      expect(verify(build(decision('reviewer-b', 5), decision('reviewer-c', 2)))).toContain('HISTORY_TIME_INVALID');
      expect(verify(build(decision('reviewer-b', 1, { recordedAt: '2027-01-01T00:00:00Z' })))).toContain('HISTORY_TIME_INVALID');
      expect(verify(build(decision('reviewer-b', 1, { recordedAt: 'yesterday' })))).toContain('HISTORY_TIME_INVALID');
    });
    it('a non-canonical reviewer id', () => {
      expect(verify(build(decision('Reviewer B', 1)))).toContain('HISTORY_REVIEWER_ID_INVALID');
    });
    it('unsupported or missing fields and a bad event id', () => {
      const h: any = three();
      h[2].extra = 1;
      expect(verify(h)).toContain('HISTORY_MALFORMED');
      expect(verify(build({ ...decision('reviewer-b', 1), eventId: 'x' }))).toContain('HISTORY_EVENT_ID_INVALID');
      expect(verify('nope')).toEqual(['HISTORY_MALFORMED']);
      expect(verify([null])).toContain('HISTORY_MALFORMED');
    });
  });

  describe('what the chain does NOT protect against (the stated threat model)', () => {
    it('removing events from the END leaves a valid chain: only an externally held head detects it', () => {
      const h = build(decision('reviewer-b', 1, { outcome: 'rejected' }), decision('reviewer-c', 2));
      const head = { sequence: 2, eventHash: h[1].eventHash };
      const truncated = h.slice(0, 1);
      expect(verify(truncated)).toEqual([]); // undetected without an anchor
      expect(verify(truncated, head)).toContain('HISTORY_HEAD_MISMATCH'); // detected against an external head
      expect(verify(h, head)).toEqual([]);
    });
    it('someone who can write the whole record can rebuild a consistent chain, so this is not tamper-proofing', () => {
      const forged = build(decision('reviewer-b', 1));
      expect(verify(forged)).toEqual([]);
      // no secret was needed: the same public hash function produced a valid-looking history for a brand new event
      const e = forged[0] as any;
      const { eventHash, ...body } = e;
      expect(eventHash).toBe(sha256Hex(stableStringify(body)));
    });
  });

  describe('standing: a rejection or objection is never silently replaced', () => {
    it('a reviewer’s latest decision is their standing; a rejection stays in force after the content changes', () => {
      const h = build(decision('reviewer-b', 1, { outcome: 'rejected' }));
      expect(standing(h)).toContain('REVIEW_NOT_APPROVED');
      expect(standing(h, 'c'.repeat(64))).toContain('REVIEW_NOT_APPROVED'); // editing does not clear it
    });
    it('only a newer decision by the same reviewer clears their rejection, and the old event is still in the history', () => {
      const h = build(decision('reviewer-b', 1, { outcome: 'rejected' }), decision('reviewer-b', 2));
      expect(standing(h)).toEqual([]);
      expect(h).toHaveLength(2);
      expect(h[0].type === 'review' && h[0].outcome).toBe('rejected');
    });
    it('a second reviewer’s approval does not override the first reviewer’s change request', () => {
      const h = build(decision('reviewer-b', 1, { outcome: 'changes_requested' }), decision('reviewer-c', 2));
      expect(standing(h)).toContain('REVIEW_NOT_APPROVED');
    });
    it('an approval is for the exact digest it recorded', () => {
      const h = build(decision('reviewer-b', 1));
      expect(standing(h, 'd'.repeat(64))).toEqual(expect.arrayContaining(['REVIEW_STALE', 'NO_INDEPENDENT_APPROVAL']));
    });
    it('an objection blocks until the reviewer who raised it resolves it in a later event', () => {
      const raised = build(decision('reviewer-b', 1, { objections: [{ objectionId: 'o1', text: 'wrong tile' }] }));
      expect(standing(raised)).toContain('UNRESOLVED_OBJECTION');
      const ref = `${raised[0].eventId}/o1`;
      const resolved = appendReviewEvent(raised, { type: 'objection_resolution', eventId: 'evt-res001', reviewerId: 'reviewer-b', recordedAt: at(2), contentDigest: DIGEST, objectionRef: ref, resolution: 'fixed in the copy' });
      expect(verify(resolved)).toEqual([]);
      expect(standing(resolved)).toEqual([]);
    });
    it('another reviewer (or the author) cannot resolve someone else’s objection', () => {
      const raised = build(decision('reviewer-b', 1, { objections: [{ objectionId: 'o1', text: 'wrong tile' }] }));
      const bad = appendReviewEvent(raised, { type: 'objection_resolution', eventId: 'evt-res002', reviewerId: 'reviewer-c', recordedAt: at(2), contentDigest: DIGEST, objectionRef: `${raised[0].eventId}/o1`, resolution: 'ok' });
      expect(verify(bad)).toContain('HISTORY_RESOLUTION_BY_OTHER_REVIEWER');
      const dangling = appendReviewEvent(raised, { type: 'objection_resolution', eventId: 'evt-res003', reviewerId: 'reviewer-b', recordedAt: at(2), contentDigest: DIGEST, objectionRef: 'evt-nothing/o9', resolution: 'ok' });
      expect(verify(dangling)).toContain('HISTORY_RESOLUTION_TARGET_MISSING');
    });
    it('an event by an unregistered or author-equivalent reviewer is flagged and never counts', () => {
      expect(standing(build(decision('stranger', 1)))).toEqual(expect.arrayContaining(['REVIEWER_UNREGISTERED', 'NO_INDEPENDENT_APPROVAL']));
      const asAuthor = evaluateStanding(build(decision('reviewer-b', 1)), { authorId: 'reviewer-b', currentDigest: DIGEST, isRegistered: () => true }).map((f) => f.code);
      expect(asAuthor).toEqual(expect.arrayContaining(['REVIEWER_IS_AUTHOR', 'NO_INDEPENDENT_APPROVAL']));
    });
    it('an approval that does not attest independence does not count', () => {
      expect(standing(build(decision('reviewer-b', 1, { independentOfAuthor: false })))).toEqual(expect.arrayContaining(['REVIEW_NOT_INDEPENDENT', 'NO_INDEPENDENT_APPROVAL']));
    });
  });

  describe('through the gate', () => {
    const base = (): GradedPositionRecord =>
      draftGradedPosition({
        certificate: structuredClone((fixtures as unknown as CanonicalPositionCertificateV1[]).find((c) => c.positionId === 's667i12')!),
        authorId: 'author-a',
        claims: [{ id: 'C2', subject: '0-1@left' }],
        copy: [{ kind: 'fact', text: 'Playing 0-1 here scores nothing.', claimIds: ['C2#0-1@left'] }],
      });
    const withEvent = (record: GradedPositionRecord, input: NewReviewEvent) => ({ ...record, reviewHistory: appendReviewEvent(record.reviewHistory, input) });
    const gate = (record: GradedPositionRecord, head?: { sequence: number; eventHash: string }) => validateGradedPositionCore(record, { now: NOW, isRegistered: (id) => REG.has(id), lookupTrustedHead: () => (head ? { status: 'head', ...head } : headOf(record.reviewHistory)) }).failures.map((f) => f.code);

    it('removing a rejection from the record is reported as a history integrity failure, not passed over', () => {
      let record = base();
      record = withEvent(record, decision('reviewer-b', 1, { outcome: 'rejected', contentDigest: reviewContentDigest(record) }));
      record = withEvent(record, decision('reviewer-c', 2, { contentDigest: reviewContentDigest(record) }));
      expect(gate(record)).toContain('REVIEW_NOT_APPROVED');
      const scrubbed = { ...record, reviewHistory: record.reviewHistory.slice(1) };
      expect(gate(scrubbed)).toContain('HISTORY_INVALID');
    });
  });
});
