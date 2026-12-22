import { describe, expect, it } from 'vitest';
import fixtures from './__fixtures__/phase21Certificates.json';
import type { CanonicalPositionCertificateV1 } from './canonicalPosition.ts';
import { draftGradedPosition, validateGradedPosition } from './positionReviewGate.ts';
import {
  validateGradedPositionCore,
  reviewContent,
  reviewContentDigest,
  tileMentions,
  type CopyLine,
  type GateDependencies,
  type GateFailureCode,
  type GradedPositionRecord,
} from './positionReviewGate.internal.ts';
import { appendReviewEvent, type TrustedHeadLookup } from './reviewHistory.ts';
import { isRegisteredReviewer, registeredReviewerCount } from './reviewerRegistry.ts';

const cert = (id = 's667i12') => structuredClone((fixtures as unknown as CanonicalPositionCertificateV1[]).find((c) => c.positionId === id)!);
// SYNTHETIC test registry. It exists only in this test file and reaches the gate through the internal core.
const TEST_REGISTRY = new Set(['reviewer-b', 'reviewer-c', 'rev-ii']);
const NOW = new Date('2026-12-01T00:00:00Z');
/** TEST-ONLY: a head lookup that simply agrees with whatever history the record carries. It proves nothing about trust. */
const agreeingHead = (record: unknown): TrustedHeadLookup => {
  const history = (record as { reviewHistory?: unknown } | null)?.reviewHistory;
  const last = Array.isArray(history) && history.length > 0 ? (history[history.length - 1] as { sequence?: unknown; eventHash?: unknown } | null) : null;
  return last && typeof last.sequence === 'number' && typeof last.eventHash === 'string' ? { status: 'head', sequence: last.sequence, eventHash: last.eventHash } : { status: 'empty' };
};
const deps = (record: unknown, over: Partial<GateDependencies> = {}): GateDependencies => ({ now: NOW, isRegistered: (id) => TEST_REGISTRY.has(id), lookupTrustedHead: () => agreeingHead(record), ...over });
const run = (record: unknown, over: Partial<GateDependencies> = {}) => validateGradedPositionCore(record, deps(record, over));
const codes = (record: unknown, over: Partial<GateDependencies> = {}): GateFailureCode[] => run(record, over).failures.map((f) => f.code);

const FACTS: CopyLine[] = [
  { kind: 'fact', text: 'Playing 0-1 here makes the open ends total 2, so it scores nothing.', claimIds: ['C2#0-1@left'] },
  { kind: 'narrative', text: 'The doorman nods and lets you through to the next table.' },
];

const draft = (over: { authorId?: string; copy?: CopyLine[]; claims?: Array<{ id: 'C2' | 'C14' | 'C1'; subject: string }> } = {}): GradedPositionRecord =>
  draftGradedPosition({
    certificate: cert(),
    authorId: over.authorId ?? 'author-a',
    claims: over.claims ?? [{ id: 'C2', subject: '0-1@left' }, { id: 'C14', subject: '0-1@left' }],
    copy: over.copy ?? FACTS,
  });

let counter = 0;
function review(record: GradedPositionRecord, reviewerId = 'reviewer-b', over: Record<string, unknown> = {}): GradedPositionRecord {
  counter += 1;
  return {
    ...record,
    reviewHistory: appendReviewEvent(record.reviewHistory, {
      type: 'review',
      eventId: `evt-${String(counter).padStart(6, '0')}`,
      reviewerId,
      recordedAt: stamp(1),
      contentDigest: reviewContentDigest(record),
      outcome: 'approved',
      independentOfAuthor: true,
      ...over,
    } as never),
  };
}
// reviews must be recorded in time order
const stamp = (n: number) => `2026-11-${String(1 + n).padStart(2, '0')}T12:00:00Z`;

describe('gate: baseline', () => {
  it('a certified, mapped, reviewed position passes under a synthetic registry', () => {
    const record = review(draft(), 'reviewer-b', { recordedAt: stamp(1) });
    expect(run(record)).toEqual({ ok: true, failures: [] });
  });
  it('an unreviewed position cannot pass', () => expect(codes(draft())).toEqual(['NO_INDEPENDENT_APPROVAL']));
  it('the production gate has an empty registry and so can approve nobody', () => {
    expect(registeredReviewerCount()).toBe(0);
    expect(isRegisteredReviewer('reviewer-b')).toBe(false);
    const record = review(draft(), 'reviewer-b', { recordedAt: stamp(1) });
    const result = validateGradedPosition(record);
    expect(result.ok).toBe(false);
    // The production gate refuses on the history head before it ever reaches the registry: no trusted store exists.
    expect(result.failures.map((f) => f.code)).toContain('HISTORY_INVALID');
    expect(result.failures.map((f) => f.detail).join(' ')).toContain('HISTORY_HEAD_UNAVAILABLE');
    // And the registry itself, consulted through the core with the real lookup, would reject this reviewer too.
    const viaRegistry = validateGradedPositionCore(record, { now: NOW, isRegistered: isRegisteredReviewer, lookupTrustedHead: () => agreeingHead(record) });
    expect(viaRegistry.failures.map((f) => f.code)).toContain('REVIEWER_UNREGISTERED');
  });
});

describe('F1: author identity is bound to approvals', () => {
  it('author A creates, reviewer B approves, authorId is changed to C: the old approval fails with REVIEW_STALE', () => {
    const record = review(draft({ authorId: 'author-a' }), 'reviewer-b', { recordedAt: stamp(1) });
    expect(run(record).ok).toBe(true);
    const relabelled = { ...record, authorId: 'author-c' };
    const found = codes(relabelled);
    expect(found).toContain('REVIEW_STALE');
    expect(found).toContain('NO_INDEPENDENT_APPROVAL');
  });
  it('a reviewer who is the author cannot be rescued by relabelling the author after the fact', () => {
    const record = review(draft({ authorId: 'reviewer-b' }), 'reviewer-b', { recordedAt: stamp(1) });
    expect(codes(record)).toContain('REVIEWER_IS_AUTHOR');
    const relabelled = { ...record, authorId: 'author-x' };
    const found = codes(relabelled);
    expect(found).toContain('REVIEW_STALE');
    expect(found).toContain('NO_INDEPENDENT_APPROVAL');
    // Limit, stated plainly: authorId is a declaration. After a relabel the position needs a NEW approval, and the gate
    // cannot know who really wrote it; independence then rests on the reviewer's attestation and on the human process.
  });
});

describe('F2: canonical identities', () => {
  it.each([
    ['zero-width space', 'author​-a'],
    ['trailing space', 'author-a '],
    ['uppercase', 'Author-A'],
    ['Cyrillic confusable', 'author-а'],
    ['empty', ''],
  ])('an author id with %s is rejected, not repaired', (_l, authorId) => {
    const record = { ...review(draft(), 'reviewer-b', { recordedAt: stamp(1) }), authorId };
    expect(codes(record)).toContain('AUTHOR_ID_INVALID');
  });
  it('a non-canonical reviewer id in the history is rejected', () => {
    const base = draft();
    const record = review(base, 'reviewer​-b', { recordedAt: stamp(1) });
    expect(codes(record)).toContain('HISTORY_INVALID');
    expect(run(record).failures.map((f) => f.detail).join(' ')).toContain('HISTORY_REVIEWER_ID_INVALID');
  });
  it('a reviewer who is confusable with the author (ASCII look-alike) is treated as the author', () => {
    const record = review(draft({ authorId: 'rev-l1' }), 'rev-ii', { recordedAt: stamp(1) });
    expect(codes(record)).toContain('REVIEWER_IS_AUTHOR');
  });
  it('separator variants of the author are the author', () => {
    const record = review(draft({ authorId: 'reviewer-b' }), 'reviewer.b', { recordedAt: stamp(1) });
    expect(codes(record, { isRegistered: () => true })).toContain('REVIEWER_IS_AUTHOR');
  });
});

describe('F3: the gate fails closed and never throws on malformed input', () => {
  const good = () => review(draft(), 'reviewer-b', { recordedAt: stamp(1) });
  const garbage: Array<[string, unknown]> = [
    ['null', null], ['undefined', undefined], ['number', 42], ['string', 'x'], ['array', []], ['empty object', {}], ['function', () => 1],
  ];
  it.each(garbage)('top-level %s is rejected without throwing', (_l, value) => {
    const result = run(value);
    expect(result.ok).toBe(false);
    expect(result.internalError).toBeUndefined();
    expect(result.failures[0].code).toBe('RECORD_MALFORMED');
  });
  it.each([
    ['non-string copy text', (r: any) => { r.copy = [42]; }],
    ['null copy line', (r: any) => { r.copy = [null]; }],
    ['copy not an array', (r: any) => { r.copy = 'hello'; }],
    ['null review event', (r: any) => { r.reviewHistory = [null]; }],
    ['reviews not an array', (r: any) => { r.reviewHistory = {}; }],
    ['null certificate', (r: any) => { r.certificate = null; }],
    ['null player view', (r: any) => { r.playerView = null; }],
    ['null nested board', (r: any) => { r.certificate.authored.board = null; }],
    ['missing claims', (r: any) => { delete r.evaluatorClaims; }],
    ['claims of primitives', (r: any) => { r.supportedClaims = [1, 2]; }],
    ['unexpected primitive for schema', (r: any) => { r.schema = 7; }],
    ['extra top-level field', (r: any) => { r.secret = 'x'; }],
  ])('%s is rejected with structured failures', (_l, mutate) => {
    const record: any = structuredClone(good());
    mutate(record);
    const result = run(record);
    expect(result.ok).toBe(false);
    expect(result.internalError).toBeUndefined();
    expect(result.failures.length).toBeGreaterThan(0);
  });
  it('a viewer who is not the player to move is a certificate failure, not an exception', () => {
    const record: any = structuredClone(good());
    record.certificate.viewerId = record.certificate.playerIds.find((id: string) => id !== record.certificate.viewerId);
    const result = run(record);
    expect(result.ok).toBe(false);
    expect(result.failures.map((f) => f.code)).toEqual(['CERTIFICATE_INVALID']);
    expect(result.failures[0].detail).toContain('VIEWER_NOT_TO_MOVE');
  });
  it('an exception inside a dependency fails closed as INTERNAL_ERROR and stays visible (not mistaken for a bad record)', () => {
    const record = good();
    expect(run(record).ok).toBe(true);
    for (const over of [
      { evaluate: () => { throw new Error('evaluator bug'); } },
      { checkCertificate: () => { throw new Error('checker bug'); } },
    ] as Partial<GateDependencies>[]) {
      const result = run(record, over);
      expect(result.ok).toBe(false);
      expect(result.failures.map((f) => f.code)).toEqual(['INTERNAL_ERROR']);
      expect(result.internalError).toBeInstanceOf(Error);
    }
  });
  it('a malformed record is never reported as an internal error, and an internal error is never reported as malformed input', () => {
    expect(run({}).internalError).toBeUndefined();
    expect(run(good(), { evaluate: () => { throw new Error('x'); } }).failures[0].code).toBe('INTERNAL_ERROR');
  });
  it('property: 400 random corruptions of an approved record never throw and are never approved', () => {
    const base = good();
    let seed = 12345;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0x100000000; };
    const junk = [null, undefined, 0, -1, NaN, '', 'x', [], {}, true, false, { a: 1 }, [1, 2, 3], '​'];
    const paths = (value: unknown, prefix: string[] = []): string[][] => {
      if (typeof value !== 'object' || value === null) return [prefix];
      return Object.keys(value as object).flatMap((k) => paths((value as Record<string, unknown>)[k], [...prefix, k])).concat([prefix]);
    };
    const all = paths(base).filter((p) => p.length > 0);
    let tried = 0;
    for (let i = 0; i < 400; i += 1) {
      const record: any = structuredClone(base);
      const path = all[Math.floor(rnd() * all.length)];
      let cursor = record;
      for (const key of path.slice(0, -1)) cursor = cursor[key];
      const last = path[path.length - 1];
      const before = JSON.stringify(record);
      if (rnd() < 0.25) delete cursor[last];
      else cursor[last] = junk[Math.floor(rnd() * junk.length)];
      if (JSON.stringify(record) === before) continue;
      tried += 1;
      let result;
      expect(() => { result = run(record); }).not.toThrow();
      expect((result as any).ok, `mutation at ${path.join('.')}`).toBe(false);
    }
    expect(tried).toBeGreaterThan(300);
  });
});

describe('F4: copy is structurally bound to evidence (this is NOT semantic verification)', () => {
  const withCopy = (copy: CopyLine[], claims?: Array<{ id: 'C2' | 'C14' | 'C1'; subject: string }>) => review(draft({ copy, claims }), 'reviewer-b', { recordedAt: stamp(1) });

  it('correctly mapped factual copy and narrative pass', () => expect(run(withCopy(FACTS)).ok).toBe(true));
  it('an unmapped factual sentence is refused', () => expect(codes(withCopy([{ kind: 'fact', text: 'Playing 0-1 scores nothing.', claimIds: [] }]))).toContain('COPY_FACT_UNLINKED'));
  it('an unknown claim id is refused', () => expect(codes(withCopy([{ kind: 'fact', text: 'Playing 0-1 scores nothing.', claimIds: ['C99#0-1@left'] }]))).toContain('COPY_CLAIM_UNKNOWN'));
  it('a well-formed id with no evidence for this position is refused as unsupported', () => {
    expect(codes(withCopy([{ kind: 'fact', text: 'You must draw.', claimIds: ['C5#0-1@left'] }]))).toContain('COPY_CLAIM_UNSUPPORTED');
    expect(codes(withCopy([{ kind: 'fact', text: 'Something.', claimIds: ['C2#9-9@left'] }]))).toContain('COPY_CLAIM_UNSUPPORTED');
  });
  it('a proven claim the position does not list as graded cannot be rendered as a graded fact', () => {
    expect(codes(withCopy([{ kind: 'fact', text: 'It fits on the left end.', claimIds: ['C1#0-1@left'] }]))).toContain('COPY_CLAIM_NOT_GRADED');
  });
  it('narrative is ungraded: it may not carry claim ids or figures', () => {
    expect(codes(withCopy([{ kind: 'narrative', text: 'The room goes quiet.', claimIds: ['C2#0-1@left'] } as never]))).toContain('RECORD_MALFORMED');
    expect(codes(withCopy([{ kind: 'narrative', text: 'You have scored 10 points.' }]))).toContain('COPY_NARRATIVE_NOT_UNGRADED');
  });
  it('a kind other than fact or narrative is refused', () => expect(codes(withCopy([{ kind: 'maybe', text: 'x' } as never]))).toContain('RECORD_MALFORMED'));
  it('editing a sentence after approval makes the approval stale', () => {
    const record = withCopy(FACTS);
    const edited = { ...record, copy: [{ ...FACTS[0], text: 'Playing 0-1 here makes the open ends total 2, so it scores two.' } as CopyLine, FACTS[1]] };
    expect(codes(edited)).toEqual(expect.arrayContaining(['REVIEW_STALE', 'NO_INDEPENDENT_APPROVAL']));
  });
  it('re-pointing a sentence at a different claim after approval also makes it stale', () => {
    const record = withCopy([{ kind: 'fact', text: 'Roughly four tiles fit.', claimIds: ['C2#0-1@left'] }]);
    const edited = { ...record, copy: [{ kind: 'fact', text: 'Roughly four tiles fit.', claimIds: ['C14#0-1@left'] } as CopyLine] };
    expect(codes(edited)).toContain('REVIEW_STALE');
  });
  it('a sentence that CONTRADICTS its claim is not detected by the machine; only a registered independent approval stands between it and the player', () => {
    const lie: CopyLine[] = [{ kind: 'fact', text: 'Playing 0-1 here scores big and keeps your turn going.', claimIds: ['C2#0-1@left'] }];
    // without a human decision it cannot pass
    expect(codes(draft({ copy: lie }))).toEqual(['NO_INDEPENDENT_APPROVAL']);
    // the structural checks alone raise no copy failure, which is exactly why the human reviewer is required
    const withApproval = review(draft({ copy: lie }), 'reviewer-b', { recordedAt: stamp(1) });
    expect(run(withApproval).failures.filter((f) => f.code.startsWith('COPY_'))).toEqual([]);
    // and an earlier approval of the TRUTHFUL sentence does not carry over to the lie
    const truthful = withCopy(FACTS);
    expect(codes({ ...truthful, copy: lie })).toContain('REVIEW_STALE');
  });
  it.each(['The best play.', 'A safer line.', 'You should take it.', 'Those are the live tiles.', 'That tile is playable.'])('secondary lint refuses judgement wording: %s', (text) => {
    expect(codes(withCopy([{ kind: 'fact', text, claimIds: ['C2#0-1@left'] }]))).toContain('COPY_BANNED_PHRASE');
  });
  it('copy may not name a tile the player cannot see (unless a fitting-tile claim is graded)', () => {
    expect(codes(withCopy([{ kind: 'fact', text: 'Opponent has 5-5.', claimIds: ['C2#0-1@left'] }]))).toContain('COPY_DISCLOSES_HIDDEN_TILE');
    expect(codes(withCopy([{ kind: 'fact', text: 'Only 1-1 would fit.', claimIds: ['C14#0-1@left'] }])).filter((c) => c === 'COPY_DISCLOSES_HIDDEN_TILE')).toEqual([]);
    expect(codes(withCopy([{ kind: 'fact', text: 'Only 1-1 would fit.', claimIds: ['C2#0-1@left'] }], [{ id: 'C2', subject: '0-1@left' }]))).toContain('COPY_DISCLOSES_HIDDEN_TILE');
  });
  it('tileMentions finds identities in several spellings', () => expect(tileMentions('the 6-6, a 3 | 4 and 0–2 but not 12-3 or 2024-5').sort()).toEqual(['0-2', '3-4', '6-6']));
});

describe('gate: certificate, evaluator, claims, view', () => {
  const good = () => review(draft(), 'reviewer-b', { recordedAt: stamp(1) });
  it('an invalid certificate stops the gate first', () => {
    const record: any = structuredClone(good());
    record.certificate.authored.players[record.certificate.viewerId].score += 1;
    expect(codes(record)).toEqual(['CERTIFICATE_INVALID']);
  });
  it('a stale or tampered evaluator record is refused', () => {
    const record: any = structuredClone(good());
    record.evaluatorClaims = record.evaluatorClaims.map((c: any) => (c.id === 'C2' ? { ...c, text: c.text.replace('nothing', '5 points') } : c));
    expect(codes(record)).toContain('EVALUATOR_RESULT_STALE');
  });
  it('a claim the evaluator did not prove cannot be graded; neither can an empty set', () => {
    const record: any = structuredClone(good());
    record.supportedClaims = [{ id: 'C5', subject: '0-1@left' }];
    expect(codes(record)).toContain('CLAIM_NOT_SUPPORTED');
    record.supportedClaims = [];
    expect(codes(record)).toContain('CLAIM_NOT_SUPPORTED');
  });
  it('a tampered player view is refused', () => {
    const record: any = structuredClone(good());
    record.playerView.opponentTileCount += 1;
    expect(codes(record)).toContain('PLAYER_VIEW_MISMATCH');
  });
  it.each([
    ['an unverified field inside authored', (r: any) => { r.certificate.authored.extra = 1; }],
    ['the certificate schema id', (r: any) => { r.certificate.schema = 'racehorse.canonical-position/v2'; }],
    ['the position id', (r: any) => { r.positionId = 'renamed'; r.certificate.positionId = 'renamed'; }],
  ])('%s after approval cannot leave the approval standing', (_l, mutate) => {
    const record: any = structuredClone(good());
    mutate(record);
    expect(run(record).ok).toBe(false);
  });
  it('a schema or grammar version change invalidates approvals (the versions are part of the digest)', () => {
    const record = good();
    const digestBefore = reviewContentDigest(record);
    expect(reviewContentDigest({ ...record, authorId: 'author-z' })).not.toBe(digestBefore);
    expect(reviewContent(record)).toContain('"grammar":"claims/2"');
    expect(reviewContent(record)).toContain('"certificate":"racehorse.canonical-position/v1"');
    expect(reviewContent(record)).toContain('"record":"racehorse.graded-position/v1"');
  });
});

describe('F5: no production caller can substitute a reviewer registry', () => {
  it('validateGradedPosition accepts exactly one argument and ignores any other', () => {
    expect(validateGradedPosition.length).toBe(1);
    const record = review(draft(), 'reviewer-b', { recordedAt: stamp(1) });
    const result = (validateGradedPosition as (...args: unknown[]) => { ok: boolean })(record, { isRegistered: () => true, knownReviewers: new Map([['reviewer-b', 'B']]), now: NOW });
    expect(result.ok).toBe(false);
  });

  const sources = import.meta.glob('/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  const importsOf = (needle: string) =>
    Object.entries(sources)
      .filter(([file, text]) => !/\.test\.tsx?$/.test(file) && !file.endsWith('/journey/canonical/phase26TestKit.ts') && new RegExp(`from\\s+['"][^'"]*${needle}(\\.ts)?['"]`).test(text))
      .map(([file]) => file)
      .sort();

  // phase26TestKit.ts is the one non-test file allowed to import the internal gate; it is exempted by exact path and is imported only by tests.
  it('only the public gate imports the internal gate', () => {
    expect(importsOf('positionReviewGate\\.internal')).toEqual(['/src/journey/canonical/playerPayload.internal.ts', '/src/journey/canonical/positionReviewGate.ts']);
  });
  it('only the public payload module imports the internal payload builder', () => {
    expect(importsOf('playerPayload\\.internal')).toEqual(['/src/journey/canonical/playerPayload.ts']);
  });
  it('the registry module exposes lookups only, never the list', () => {
    const text = sources['/src/journey/canonical/reviewerRegistry.ts'];
    const exported = [...text.matchAll(/^export (?:const|function) (\w+)/gm)].map((m) => m[1]).sort();
    expect(exported).toEqual(['isRegisteredReviewer', 'registeredReviewerCount']);
  });
});

describe('the exempted test kit is used by tests only', () => {
  const sources = import.meta.glob('/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  it('no production module imports phase26TestKit', () => {
    const importers = Object.entries(sources)
      .filter(([file, text]) => /from\s+['"][^'"]*phase26TestKit(\.ts)?['"]/.test(text) && !/\.test\.tsx?$/.test(file))
      .map(([file]) => file);
    expect(importers).toEqual([]);
  });
});
