import fixtures from './__fixtures__/phase21Certificates.json';
import type { CanonicalPositionCertificateV1 } from './canonicalPosition.ts';
import { reviewContentDigest, draftGradedPosition } from './positionReviewGate.ts';
import { validateGradedPositionCore, type CopyLine, type GateDependencies, type GradedPositionRecord } from './positionReviewGate.internal.ts';
import { appendReviewEvent, type NewReviewEvent, type TrustedHeadLookup } from './reviewHistory.ts';

/** TEST-ONLY helpers shared by the Phase 2.6 tests. Nothing here is imported by production code. */
export const cert = (id = 's667i12') => structuredClone((fixtures as unknown as CanonicalPositionCertificateV1[]).find((c) => c.positionId === id)!);
export const NOW = new Date('2026-12-01T00:00:00Z');
export const REG = new Set(['reviewer-b', 'reviewer-c']);
export const headOf = (history: unknown): TrustedHeadLookup => {
  const last = Array.isArray(history) && history.length > 0 ? (history[history.length - 1] as { sequence?: unknown; eventHash?: unknown } | null) : null;
  return last && typeof last.sequence === 'number' && typeof last.eventHash === 'string' ? { status: 'head', sequence: last.sequence, eventHash: last.eventHash } : { status: 'empty' };
};
/** TEST-ONLY synthetic dependencies: a registry of two made-up reviewers and a head lookup that agrees with the record. */
export const depsFor = (record: unknown, over: Partial<GateDependencies> = {}): GateDependencies => ({
  now: NOW,
  isRegistered: (id) => REG.has(id),
  lookupTrustedHead: () => headOf((record as { reviewHistory?: unknown } | null)?.reviewHistory),
  ...over,
});
export const COPY: CopyLine[] = [{ kind: 'fact', text: 'Playing 0-1 here makes the open ends total 2, so it scores nothing.', claimIds: ['C2#0-1@left'] }, { kind: 'narrative', text: 'The doorman nods.' }];
export const draft = (over: { copy?: CopyLine[]; claims?: Array<{ id: 'C2' | 'C14'; subject: string }>; id?: string } = {}) =>
  draftGradedPosition({ certificate: cert(over.id), authorId: 'author-a', claims: over.claims ?? [{ id: 'C2', subject: '0-1@left' }], copy: over.copy ?? COPY });
let counter = 0;
export const event = (reviewerId: string, record: GradedPositionRecord, over: Partial<Extract<NewReviewEvent, { type: 'review' }>> = {}): NewReviewEvent => {
  counter += 1;
  return { type: 'review', eventId: `p26-${String(counter).padStart(6, '0')}`, reviewerId, recordedAt: '2026-11-02T12:00:00Z', contentDigest: reviewContentDigest(record), outcome: 'approved', independentOfAuthor: true, ...over };
};
export const approved = (record = draft()): GradedPositionRecord => ({ ...record, reviewHistory: appendReviewEvent(record.reviewHistory, event('reviewer-b', record)) });
export const codes = (record: unknown) => validateGradedPositionCore(record, depsFor(record)).failures.map((f) => f.code);

