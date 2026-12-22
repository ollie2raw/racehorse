import { CANONICAL_POSITION_SCHEMA, checkCanonicalPositionCertificate, stableStringify, type CanonicalPositionCertificateV1, type CertificateCheckResult } from './canonicalPosition.ts';
import {
  APPROVED_CLAIM_IDS,
  BANNED_CLAIM_PHRASES,
  EVALUATOR_GRAMMAR_VERSION,
  buildClaims,
  evaluateOwnTurn,
  projectPlayerView,
  type Claim,
  type ClaimId,
  type PlayerView,
  type TurnEvaluation,
} from './exactFactEvaluator.ts';
import { evaluateStanding, verifyReviewHistory, type ReviewEvent, type TrustedHeadLookup } from './reviewHistory.ts';
import { parseCanonicalId } from './reviewerIdentity.ts';
import { SnapshotRejected, snapshotUntrusted } from './safeSnapshot.ts';
import { sha256Hex } from './sha256.ts';
import type { GameState } from '@racehorse/game-core';

/**
 * INTERNAL gate core. It takes its reviewer lookup and clock as parameters so tests can exercise the rules with a
 * synthetic registry. Production code must NOT import this file: use `positionReviewGate.ts`, which binds the private
 * production registry, the (always unavailable) trusted head lookup and the real clock. An import-scan test fails if any other
 * module imports this one; that is a tripwire over static import strings, not a security boundary.
 */
export const GRADED_POSITION_SCHEMA = 'racehorse.graded-position/v1' as const;
export const REVIEW_GATE_VERSION = 'gate/2' as const;

/** `${claimId}#${subject}`, e.g. "C2#0-1@left". */
export type ClaimRef = string;

export type CopyLine =
  /** A factual player-facing sentence. It must cite the evaluator claims that support it. */
  | { kind: 'fact'; text: string; claimIds: ClaimRef[] }
  /** Story or flavour. Explicitly ungraded: it makes no factual claim about the position. */
  | { kind: 'narrative'; text: string };

export interface GradedPositionRecord {
  schema: typeof GRADED_POSITION_SCHEMA;
  positionId: string;
  authorId: string;
  certificate: CanonicalPositionCertificateV1;
  evaluatorClaims: Claim[];
  supportedClaims: Array<{ id: ClaimId; subject: string }>;
  playerView: PlayerView;
  copy: CopyLine[];
  reviewHistory: ReviewEvent[];
}

export type GateFailureCode =
  | 'RECORD_MALFORMED'
  | 'POSITION_ID_MISMATCH'
  | 'AUTHOR_ID_INVALID'
  | 'CERTIFICATE_INVALID'
  | 'EVALUATOR_RESULT_MISSING'
  | 'EVALUATOR_RESULT_STALE'
  | 'CLAIM_NOT_SUPPORTED'
  | 'PLAYER_VIEW_MISMATCH'
  | 'COPY_FACT_UNLINKED'
  | 'COPY_CLAIM_UNKNOWN'
  | 'COPY_CLAIM_UNSUPPORTED'
  | 'COPY_CLAIM_NOT_GRADED'
  | 'COPY_NARRATIVE_NOT_UNGRADED'
  | 'COPY_BANNED_PHRASE'
  | 'COPY_DISCLOSES_HIDDEN_TILE'
  | 'HISTORY_INVALID'
  | 'REVIEWER_UNREGISTERED'
  | 'REVIEWER_IS_AUTHOR'
  | 'REVIEW_NOT_INDEPENDENT'
  | 'REVIEW_STALE'
  | 'REVIEW_NOT_APPROVED'
  | 'UNRESOLVED_OBJECTION'
  | 'NO_INDEPENDENT_APPROVAL'
  | 'INTERNAL_ERROR';

export interface GateFailure {
  code: GateFailureCode;
  detail: string;
}

export interface GateResult {
  ok: boolean;
  failures: GateFailure[];
  /** Set only for a genuine internal failure (a bug), as opposed to a malformed or unapproved record. */
  internalError?: unknown;
}

export interface GateDependencies {
  now: Date;
  isRegistered: (reviewerId: string) => boolean;
  /** Replaceable so tests can prove a throwing dependency fails closed. */
  checkCertificate?: (certificate: CanonicalPositionCertificateV1) => CertificateCheckResult;
  evaluate?: (state: GameState, viewerId: string) => TurnEvaluation;
  /**
   * Where the trusted head for a position comes from. REQUIRED: there is no way to run the gate without one. The
   * production wrapper binds `trustedHistoryHead.ts`; tests bind a synthetic lookup. A throwing lookup counts as unavailable.
   */
  lookupTrustedHead: (positionId: string) => TrustedHeadLookup;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const RECORD_KEYS = ['schema', 'positionId', 'authorId', 'certificate', 'evaluatorClaims', 'supportedClaims', 'playerView', 'copy', 'reviewHistory'];

/**
 * What an approval is an approval OF. Everything a player could see or a reviewer judged is in here, together with the
 * schema and grammar versions, so a change to any of it (including who the author is) makes earlier approvals stale.
 */
export function reviewContent(record: GradedPositionRecord): string {
  return stableStringify({
    versions: { record: GRADED_POSITION_SCHEMA, certificate: CANONICAL_POSITION_SCHEMA, grammar: EVALUATOR_GRAMMAR_VERSION, gate: REVIEW_GATE_VERSION },
    positionId: record.positionId,
    authorId: record.authorId,
    certificate: record.certificate,
    evaluatorClaims: record.evaluatorClaims,
    supportedClaims: record.supportedClaims,
    playerView: record.playerView,
    copy: record.copy,
  });
}

export const reviewContentDigest = (record: GradedPositionRecord): string => sha256Hex(reviewContent(record));

const WORD = '(?:zero|blank|one|two|three|four|five|six)';
const WORD_VALUE: Record<string, number> = { zero: 0, blank: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
/** Hyphen-like characters folded to '-' before matching (NFKC already folds U+FE63 and U+FF0D): U+2010 to U+2015 (hyphen, non-breaking hyphen, figure dash, en dash, em dash, horizontal bar) and U+2212 (minus). */
const DASHES = /[\u2010-\u2015\u2212]/g;
/** Digit pairs 0-6 joined by - | / : with any spaces around the separator, not part of a longer number, date, time, decimal, ordinal or identifier. */
const TILE_DIGITS = /(?<![0-9A-Za-z.,/:|-])([0-6]) *[-|/:] *([0-6])(?![0-9A-Za-z]|[.,]?[0-9]| *[-|/:] *[0-9])/g;
/** Number words joined by a hyphen, optionally spaced (three-four, six - six); "double six", "double-six", "double 6", "double-6". */
const TILE_WORDS = new RegExp(`(?<![A-Za-z]-)\\b(${WORD}) *- *(${WORD})\\b(?!-[A-Za-z])|\\bdouble[ -]+(${WORD}|[0-6])\\b`, 'gi');
/** "," "x" or "to" are ambiguous on their own (a list, a size, a range), so they count only next to the word tile(s)/domino(es): "tile 3, 4", "the 3 x 4 domino". */
const TILE_CONTEXT_SEPARATOR = '(?:,| x | to )';
const TILE_AFTER_NOUN = new RegExp(`\\b(?:tiles?|dominos?|dominoes) +([0-6]) *${TILE_CONTEXT_SEPARATOR} *([0-6])(?![0-9A-Za-z]|[.,]?[0-9]| *(?:,|&|and\\b|or\\b))`, 'gi');
const TILE_BEFORE_NOUN = new RegExp(`(?<![0-9A-Za-z.,/:|-])([0-6]) *${TILE_CONTEXT_SEPARATOR} *([0-6]) +(?:tiles?|dominos?|dominoes)\\b`, 'gi');

const wordValue = (raw: string): number => (/^[0-6]$/.test(raw) ? Number(raw) : WORD_VALUE[raw.toLowerCase()]);

/**
 * SECONDARY LINT, not a truth check and NOT a security boundary. The authoritative checks are the certificate replay and
 * the evaluator; this only catches careless wording that names a tile the player should not be told about.
 *
 * Finds (after Unicode NFKC normalisation and folding of hyphen variants U+2010 to U+2015 and U+2212 to '-', with any run
 * of spaces around the separator): 3-4, 3|4, 3/4, 3:4, 3 - 4, fullwidth forms; three-four, six - six, three\u2013four (en dash),
 * three\u2011four (non-breaking hyphen); double six, double-six, double 6, double-6; and, only beside the word tile/domino,
 * "tile 3, 4", "3 x 4 tile", "the 3 to 4 domino".
 *
 * Known ambiguity (it errs toward flagging, so an author may have to reword): ratios (1:2, 3/4), scores (3:4), page
 * numbers and ranges (page 3-4, about 5-6 tiles), and any other pair of digits 0-6 joined by a separator are
 * reported as tiles. Not reported, by design: dates (1/2/2024), times (12:30), decimals (3.5-4), longer numbers (10-4,
 * 3-4-5), a digit run into letters (3-4th, v3-4), measurements (3x4 ft), space-separated words ("six four"), "the six and
 * the four", a tile described without naming both values, and other languages.
 */
export function tileMentions(text: string): string[] {
  const normal = text.normalize('NFKC').replace(DASHES, '-');
  const found = new Set<string>();
  const add = (a: number, b: number) => found.add(`${Math.min(a, b)}-${Math.max(a, b)}`);
  for (const match of normal.matchAll(TILE_DIGITS)) add(Number(match[1]), Number(match[2]));
  for (const match of normal.matchAll(TILE_WORDS)) {
    if (match[1] !== undefined) add(wordValue(match[1]), wordValue(match[2]));
    else add(wordValue(match[3]), wordValue(match[3]));
  }
  for (const regex of [TILE_AFTER_NOUN, TILE_BEFORE_NOUN]) for (const match of normal.matchAll(regex)) add(Number(match[1]), Number(match[2]));
  return [...found];
}

/** Shape validation: never throws, and runs before anything reads a nested field. */
export function recordShapeFailures(record: unknown): GateFailure[] {
  const out: GateFailure[] = [];
  const bad = (detail: string) => out.push({ code: 'RECORD_MALFORMED', detail });
  if (!isRecord(record)) return [{ code: 'RECORD_MALFORMED', detail: 'the record is not an object' }];
  for (const key of Object.keys(record)) if (!RECORD_KEYS.includes(key)) bad(`unsupported field "${key}"`);
  for (const key of RECORD_KEYS) if (!(key in record)) bad(`missing field "${key}"`);
  if (record.schema !== GRADED_POSITION_SCHEMA) bad(`schema is ${JSON.stringify(record.schema)}, expected ${GRADED_POSITION_SCHEMA}`);
  if (typeof record.positionId !== 'string' || record.positionId.length === 0) bad('positionId must be a non-empty string');
  if (typeof record.authorId !== 'string') bad('authorId must be a string');
  if (!isRecord(record.certificate)) bad('certificate must be an object');
  if (!isRecord(record.playerView)) bad('playerView must be an object');
  const claimList = (value: unknown, label: string, fields: string[]) => {
    if (!Array.isArray(value)) return bad(`${label} must be an array`);
    value.forEach((entry, index) => {
      if (!isRecord(entry) || fields.some((f) => typeof entry[f] !== 'string')) bad(`${label}[${index}] must be an object with string ${fields.join(', ')}`);
    });
  };
  claimList(record.evaluatorClaims, 'evaluatorClaims', ['id', 'subject', 'text']);
  claimList(record.supportedClaims, 'supportedClaims', ['id', 'subject']);
  if (!Array.isArray(record.copy)) bad('copy must be an array');
  else {
    record.copy.forEach((line, index) => {
      if (!isRecord(line) || typeof line.text !== 'string' || line.text.trim().length === 0) return bad(`copy[${index}] must be an object with a non-empty string text`);
      if (line.kind === 'fact') {
        if (!Array.isArray(line.claimIds) || line.claimIds.some((c) => typeof c !== 'string')) bad(`copy[${index}].claimIds must be an array of strings`);
        for (const key of Object.keys(line)) if (!['kind', 'text', 'claimIds'].includes(key)) bad(`copy[${index}] has unsupported field "${key}"`);
      } else if (line.kind === 'narrative') {
        for (const key of Object.keys(line)) if (!['kind', 'text'].includes(key)) bad(`copy[${index}] is narrative and may not carry "${key}"; narrative is ungraded and is not mapped to claims`);
      } else bad(`copy[${index}].kind must be "fact" or "narrative"`);
    });
  }
  if (!Array.isArray(record.reviewHistory)) bad('reviewHistory must be an array');
  return out;
}

export interface SnapshotValidation {
  result: GateResult;
  /** The exact, frozen, validated data. Non-null only when `result.ok`. Everything downstream must be built from THIS. */
  snapshot: Readonly<GradedPositionRecord> | null;
}

export function validateGradedPositionCore(input: unknown, deps: GateDependencies): GateResult {
  return validateAndSnapshot(input, deps).result;
}

/**
 * Validates ONE snapshot of the input and hands that snapshot back, so a caller that needs the validated content (the
 * payload builder) never reads the original again. Untrusted input is rejected with structured failures; a thrown error
 * from inside the gate's own logic is a bug and is reported as INTERNAL_ERROR with the error attached.
 */
export function validateAndSnapshot(input: unknown, deps: GateDependencies): SnapshotValidation {
  let record: Readonly<GradedPositionRecord>;
  try {
    record = snapshotUntrusted<GradedPositionRecord>(input);
  } catch (error) {
    if (error instanceof SnapshotRejected) return { result: { ok: false, failures: [{ code: 'RECORD_MALFORMED', detail: `the record is not safe, bounded plain data: ${error.reason}` }] }, snapshot: null };
    return { result: { ok: false, failures: [{ code: 'INTERNAL_ERROR', detail: `the snapshot could not be taken: ${error instanceof Error ? error.message : String(error)}` }], internalError: error }, snapshot: null };
  }
  const failures: GateFailure[] = [];
  const fail = (code: GateFailureCode, detail: string) => failures.push({ code, detail });
  try {
    const shape = recordShapeFailures(record);
    if (shape.length > 0) return { result: { ok: false, failures: shape }, snapshot: null };
    // 0a. the record is about the position its certificate certifies. Nothing below (the certificate, the claims, the
    //     trusted-head lookup, the payload) may use any other identity.
    const certifiedId = (record.certificate as { positionId?: unknown }).positionId;
    if (typeof certifiedId !== 'string' || certifiedId !== record.positionId) {
      return { result: { ok: false, failures: [{ code: 'POSITION_ID_MISMATCH', detail: `record.positionId ${JSON.stringify(record.positionId)} is not the certified position ${JSON.stringify(typeof certifiedId === 'string' ? certifiedId : null)}; a record may be reviewed and served only as the position its certificate certifies` }] }, snapshot: null };
    }
    // 0. identity of the author
    const author = parseCanonicalId(record.authorId);
    if (!author.ok) fail('AUTHOR_ID_INVALID', `authorId is not a canonical id (${author.reason})`);

    // 1. a valid canonical certificate (this includes: the viewer is the player to move)
    const certificate = (deps.checkCertificate ?? checkCanonicalPositionCertificate)(structuredClone(record.certificate));
    if (!certificate.ok || !certificate.replayed) {
      fail('CERTIFICATE_INVALID', certificate.failures.map((f) => f.code).join(', ') || 'certificate did not replay');
      return { result: { ok: false, failures }, snapshot: null };
    }
    const state = certificate.replayed;
    const viewerId = record.certificate.viewerId;

    // 2. recorded evaluator claims that are still what the evaluator proves, and a claim set drawn from them
    if (record.evaluatorClaims.length === 0) fail('EVALUATOR_RESULT_MISSING', 'no recorded evaluator claims');
    const evaluation = (deps.evaluate ?? evaluateOwnTurn)(state, viewerId);
    const proven = buildClaims(evaluation);
    if (stableStringify(record.evaluatorClaims) !== stableStringify(proven)) fail('EVALUATOR_RESULT_STALE', 'recorded evaluator claims differ from what the evaluator proves for this certified position now');
    const provenRefs = new Set(proven.map((c) => `${c.id}#${c.subject}`));
    const gradedRefs = new Set<string>();
    for (const claim of record.supportedClaims) {
      gradedRefs.add(`${claim.id}#${claim.subject}`);
      if (!(APPROVED_CLAIM_IDS as readonly string[]).includes(claim.id) || !provenRefs.has(`${claim.id}#${claim.subject}`)) {
        fail('CLAIM_NOT_SUPPORTED', `${claim.id} about ${claim.subject} is not an approved claim proven for this position`);
      }
    }
    if (record.supportedClaims.length === 0) fail('CLAIM_NOT_SUPPORTED', 'a graded position must declare the claims it grades');

    // 3. a clear player-view projection
    const view = projectPlayerView(state, viewerId);
    if (stableStringify(record.playerView) !== stableStringify(view)) fail('PLAYER_VIEW_MISMATCH', 'the recorded player view is not the projection of the certified position');

    // 4. copy: structural mapping to evidence. This does NOT verify that a sentence says what its claims prove;
    //    the independent human reviewer is responsible for that. The phrase and tile checks below are secondary lint.
    const visible = new Set<string>(view.rack);
    const board = state.board;
    if (board) {
      const placed = [...board.mainLine.map((p) => p.tile), ...board.hubDoubles.flatMap((h) => h.branches.flatMap((b) => (b ? b.tiles.map((p) => p.tile) : [])))];
      for (const tile of placed) visible.add(`${Math.min(tile.low, tile.high)}-${Math.max(tile.low, tile.high)}`);
    }
    const nameable = new Set(visible);
    if (record.supportedClaims.some((c) => c.id === 'C14' || c.id === 'C15')) {
      for (const facts of [evaluation.unseenNow, ...Object.values(evaluation.unseenAfterFirstPlay)]) facts.fitting.forEach((t) => nameable.add(t));
    }
    record.copy.forEach((line, index) => {
      const where = `copy[${index}]`;
      if (line.kind === 'fact') {
        if (line.claimIds.length === 0) fail('COPY_FACT_UNLINKED', `${where} states a fact but cites no claim: ${line.text}`);
        for (const ref of line.claimIds) {
          const id = ref.split('#')[0];
          if (!(APPROVED_CLAIM_IDS as readonly string[]).includes(id)) fail('COPY_CLAIM_UNKNOWN', `${where} cites ${JSON.stringify(ref)}, which is not a claim in the approved grammar`);
          else if (!provenRefs.has(ref)) fail('COPY_CLAIM_UNSUPPORTED', `${where} cites ${ref}, which the evaluator does not prove for this position`);
          else if (!gradedRefs.has(ref)) fail('COPY_CLAIM_NOT_GRADED', `${where} cites ${ref}, which this position does not list among its graded claims`);
        }
      }
      const banned = line.text.match(BANNED_CLAIM_PHRASES);
      if (banned) fail('COPY_BANNED_PHRASE', `${where}: "${banned[0]}" (secondary lint, not proof of correctness)`);
      if (line.kind === 'narrative' && /\p{Nd}/u.test(line.text.normalize('NFKC'))) fail('COPY_NARRATIVE_NOT_UNGRADED', `${where} is marked narrative but contains digits; a figure is a fact and needs a claim`);
      for (const mention of tileMentions(line.text)) {
        if (!nameable.has(mention)) fail('COPY_DISCLOSES_HIDDEN_TILE', `${where} names ${mention}, which is not a tile the player can see or a public fitting identity`);
      }
    });

    // 5. append-only independent review
    let trustedHead: TrustedHeadLookup;
    try {
      trustedHead = deps.lookupTrustedHead(certifiedId);
    } catch (error) {
      trustedHead = { status: 'unavailable', reason: `the lookup threw: ${error instanceof Error ? error.message : String(error)}` };
    }
    const historyFailures = verifyReviewHistory(record.reviewHistory, { now: deps.now, trustedHead });
    if (historyFailures.length > 0) {
      for (const f of historyFailures) fail('HISTORY_INVALID', `${f.code}: ${f.detail}`);
    } else if (author.ok) {
      for (const f of evaluateStanding(record.reviewHistory, { authorId: author.id, currentDigest: reviewContentDigest(record), isRegistered: deps.isRegistered })) fail(f.code, f.detail);
    }
    return { result: { ok: failures.length === 0, failures }, snapshot: failures.length === 0 ? record : null };
  } catch (error) {
    // A bug, not a bad record. Fail closed, and keep the error so it is visible to whoever is developing.
    return { result: { ok: false, failures: [{ code: 'INTERNAL_ERROR', detail: `the gate could not complete: ${error instanceof Error ? error.message : String(error)}` }], internalError: error }, snapshot: null };
  }
}
