import { stableStringify } from './canonicalPosition.ts';
import { parseCanonicalId, sameOrConfusableIdentity } from './reviewerIdentity.ts';
import { SNAPSHOT_LIMITS, snapshotUntrusted } from './safeSnapshot.ts';
import { sha256Hex } from './sha256.ts';

/**
 * Append-only review history for one graded position.
 *
 * Every review, objection and resolution is a new EVENT. Nothing is overwritten or deleted by the API: a rejection
 * stays in the history after the position is edited, and an objection stays open until the reviewer who raised it
 * resolves it in a later event.
 *
 * THREAT MODEL AND LIMITS (read before relying on this)
 *  - Each event carries a SHA-256 hash over its own content and the previous event's hash, a strictly increasing
 *    sequence number and a unique id. That detects ACCIDENTAL or CARELESS edits: a changed field, a removed or
 *    reordered event in the middle of the list, a duplicated id, an event inserted without recomputing the chain.
 *  - It is NOT tamper-proofing. The chain uses no secret and no signature, so anyone who can write the record can
 *    rebuild the whole chain consistently. Removing events from the END of the list also leaves a valid chain. Both
 *    are detectable only against a head (`sequence` + `eventHash`) held where the editor cannot write. Verification
 *    therefore REQUIRES a `TrustedHeadLookup` and fails (HISTORY_HEAD_UNAVAILABLE) when none can be obtained; the
 *    contract and the missing component are described in `trustedHistoryHead.ts`.
 *  - Real tamper resistance needs external signatures or append-only trusted storage. Both are outside this phase.
 *  - Timestamps are supplied by the caller and are only checked for order and for not being in the future.
 */
export const REVIEW_EVENT_SCHEMA = 'racehorse.review-event/v1' as const;

export type ReviewOutcome = 'approved' | 'changes_requested' | 'rejected';

export interface RaisedObjection {
  /** Unique within the event that raises it. */
  objectionId: string;
  text: string;
}

interface EventBase {
  schema: typeof REVIEW_EVENT_SCHEMA;
  eventId: string;
  /** 1-based, strictly +1 per event. */
  sequence: number;
  reviewerId: string;
  /** ISO 8601. */
  recordedAt: string;
  /** SHA-256 of the exact content that was reviewed (`reviewContent`). */
  contentDigest: string;
  previousEventHash: string | null;
  eventHash: string;
}

export interface ReviewDecisionEvent extends EventBase {
  type: 'review';
  outcome: ReviewOutcome;
  /** The reviewer attests they did not author or edit this position. */
  independentOfAuthor: boolean;
  objections: RaisedObjection[];
  note: string;
}

export interface ObjectionResolutionEvent extends EventBase {
  type: 'objection_resolution';
  /** `${eventId}/${objectionId}` of the objection being resolved. */
  objectionRef: string;
  resolution: string;
}

export type ReviewEvent = ReviewDecisionEvent | ObjectionResolutionEvent;

export type NewReviewEvent =
  | { type: 'review'; eventId: string; reviewerId: string; recordedAt: string; contentDigest: string; outcome: ReviewOutcome; independentOfAuthor: boolean; objections?: RaisedObjection[]; note?: string }
  | { type: 'objection_resolution'; eventId: string; reviewerId: string; recordedAt: string; contentDigest: string; objectionRef: string; resolution: string };

export type HistoryFailureCode =
  | 'HISTORY_MALFORMED'
  | 'HISTORY_EVENT_ID_INVALID'
  | 'HISTORY_EVENT_ID_DUPLICATE'
  | 'HISTORY_SEQUENCE_BROKEN'
  | 'HISTORY_CHAIN_BROKEN'
  | 'HISTORY_HASH_MISMATCH'
  | 'HISTORY_TIME_INVALID'
  | 'HISTORY_REVIEWER_ID_INVALID'
  | 'HISTORY_RESOLUTION_TARGET_MISSING'
  | 'HISTORY_RESOLUTION_BY_OTHER_REVIEWER'
  | 'HISTORY_RESOLUTION_REPEATED'
  | 'HISTORY_OBJECTION_INVALID'
  | 'HISTORY_OBJECTION_DUPLICATE'
  | 'HISTORY_TOO_LONG'
  | 'HISTORY_HEAD_UNAVAILABLE'
  | 'HISTORY_HEAD_MISMATCH';

export interface HistoryFailure {
  code: HistoryFailureCode;
  detail: string;
}

/**
 * The most events one position's history may hold. Chosen to be the limit that actually binds in normal use: a position
 * reviewed a thousand times is already pathological (a handful is typical), and a typical event is about 500 characters
 * of text, so 1,000 events is about 0.5 MB, well inside the 2,000,000-character snapshot budget. Events with long notes
 * or objections can reach the TEXT budget first; then the record is rejected as RECORD_MALFORMED ("characters of text
 * in total"). The array limit of 20,000 in safeSnapshot.ts is never the effective limit for a history. Exceeding this
 * count is HISTORY_TOO_LONG, in `verifyReviewHistory` and in `appendReviewEvent`.
 */
export const MAX_REVIEW_HISTORY_EVENTS = 1_000;

export const EVENT_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{5,63}$/;
/**
 * Neither pattern allows '/', so `${eventId}/${objectionId}` has exactly one reading: an objection reference cannot be
 * forged by moving the slash. Event ids are unique, so a reference names exactly one objection in one event.
 */
export const OBJECTION_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/**
 * THE timestamp format: ISO-8601 date-time with seconds and an EXPLICIT zone, `YYYY-MM-DDTHH:MM:SS[.fff](Z|+HH:MM|-HH:MM)`,
 * upper-case `T` and `Z`, one to three fractional digits. Nothing else is accepted and nothing is repaired: no date-only
 * or partial values, no missing zone, no `Date.parse` leniency ("1", "2020", "Jan 1 2020"), no leap second (`:60`).
 * Returns the instant in epoch milliseconds, or null. The string itself (not the instant) is what the event hash covers,
 * so the digest is deterministic.
 *
 * Documented behaviour, deliberately NOT changed (changing it would alter which histories verify and the meaning of
 * existing hashes): `-00:00` is accepted and equals `Z`; year 0000 through 9999 are accepted; two different strings for
 * ONE instant (`...12:00:00Z`, `...14:00:00+02:00`, `...12:00:00.000Z`) are both valid, order identically (ordering is by
 * instant) and produce DIFFERENT event hashes, because the hash covers the exact string. A writer should therefore
 * always emit one form (UTC, `Z`); a verifier never rewrites a timestamp.
 */
const TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(?:Z|([+-])(\d{2}):(\d{2}))$/;
export function parseStrictTimestamp(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const m = TIMESTAMP_PATTERN.exec(raw);
  if (!m) return null;
  const [year, month, day, hour, minute, second] = [m[1], m[2], m[3], m[4], m[5], m[6]].map(Number);
  const offsetHour = m[9] === undefined ? 0 : Number(m[9]);
  const offsetMinute = m[10] === undefined ? 0 : Number(m[10]);
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59 || offsetHour > 23 || offsetMinute > 59) return null;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (day < 1 || day > daysInMonth) return null;
  const instant = Date.parse(raw);
  return Number.isFinite(instant) ? instant : null;
}

type EventBody = Omit<ReviewDecisionEvent, 'eventHash'> | Omit<ObjectionResolutionEvent, 'eventHash'>;
const hashOf = (event: EventBody): string => sha256Hex(stableStringify(event));

/**
 * AUTHORING-SIDE API. Builds the next event. The input is first copied through `snapshotUntrusted` (and thawed), so
 * the hash covers exactly the content that is stored, a later change to the caller's objects (or a getter that answers
 * differently the second time) cannot make the stored event differ from its hash, and the event shares nothing with the
 * caller. Hostile or oversized input throws `SnapshotRejected`; going past MAX_REVIEW_HISTORY_EVENTS throws `RangeError`.
 */
export function appendReviewEvent(history: readonly ReviewEvent[], rawInput: NewReviewEvent): ReviewEvent[] {
  if (history.length >= MAX_REVIEW_HISTORY_EVENTS) throw new RangeError(`HISTORY_TOO_LONG: a history may hold at most ${MAX_REVIEW_HISTORY_EVENTS} events`);
  const input = structuredClone(snapshotUntrusted<NewReviewEvent>(rawInput)) as NewReviewEvent;
  const previous = history.length > 0 ? history[history.length - 1] : null;
  const base = {
    schema: REVIEW_EVENT_SCHEMA,
    eventId: input.eventId,
    sequence: history.length + 1,
    reviewerId: input.reviewerId,
    recordedAt: input.recordedAt,
    contentDigest: input.contentDigest,
    previousEventHash: previous ? previous.eventHash : null,
  };
  const body: EventBody =
    input.type === 'review'
      ? { ...base, type: 'review', outcome: input.outcome, independentOfAuthor: input.independentOfAuthor, objections: input.objections ?? [], note: input.note ?? '' }
      : { ...base, type: 'objection_resolution', objectionRef: input.objectionRef, resolution: input.resolution };
  return [...history, { ...body, eventHash: hashOf(body) } as ReviewEvent];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const DECISION_KEYS = ['schema', 'eventId', 'sequence', 'reviewerId', 'recordedAt', 'contentDigest', 'previousEventHash', 'eventHash', 'type', 'outcome', 'independentOfAuthor', 'objections', 'note'];
const RESOLUTION_KEYS = ['schema', 'eventId', 'sequence', 'reviewerId', 'recordedAt', 'contentDigest', 'previousEventHash', 'eventHash', 'type', 'objectionRef', 'resolution'];

/**
 * What a TRUSTED history store says about one position. The value is only as trustworthy as the component that produced
 * it: see `trustedHistoryHead.ts` for the contract. `unavailable` is a first-class answer and ALWAYS fails verification;
 * there is no option that skips the head check.
 */
export type TrustedHeadLookup = { status: 'unavailable'; reason: string } | { status: 'empty' } | { status: 'head'; sequence: number; eventHash: string };

/**
 * Reads a trusted-head answer strictly. The answer must be a plain data object with EXACTLY the documented keys: a
 * Promise, a thenable, a class instance, an extra field, a getter or a wrongly typed value is not an answer. Anything
 * that is not exactly one of the three shapes is `unavailable`, which fails verification.
 */
export function parseTrustedHead(answer: unknown): TrustedHeadLookup {
  const unavailable = (reason: string): TrustedHeadLookup => ({ status: 'unavailable', reason });
  let data: Record<string, unknown>;
  try {
    data = snapshotUntrusted<Record<string, unknown>>(answer, { ...SNAPSHOT_LIMITS, maxDepth: 2, maxKeysPerObject: 4, maxNodes: 16 });
  } catch {
    return unavailable('the trusted head answer was not plain data');
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return unavailable('the trusted head answer was not an object');
  const keys = Object.keys(data).sort().join(',');
  if (data.status === 'unavailable' && keys === 'reason,status' && typeof data.reason === 'string') return { status: 'unavailable', reason: data.reason };
  if (data.status === 'empty' && keys === 'status') return { status: 'empty' };
  if (data.status === 'head' && keys === 'eventHash,sequence,status' && typeof data.sequence === 'number' && Number.isSafeInteger(data.sequence) && data.sequence >= 1 && typeof data.eventHash === 'string' && /^[0-9a-f]{64}$/.test(data.eventHash)) {
    return { status: 'head', sequence: data.sequence, eventHash: data.eventHash };
  }
  return unavailable('the trusted head answer did not match any documented shape exactly');
}

/**
 * Checks the chain, the ordering, the ids and the shape. It does not decide whether anyone is approved.
 * AUTHORING/INTERNAL API: it accepts whatever head the caller passes. Only `validateGradedPosition` binds the head to the
 * (currently always unavailable) trusted lookup; this function is not a trust boundary.
 */
export function verifyReviewHistory(history: unknown, options: { now: Date; trustedHead: TrustedHeadLookup }): HistoryFailure[] {
  const failures: HistoryFailure[] = [];
  const fail = (code: HistoryFailureCode, detail: string) => failures.push({ code, detail });
  if (!Array.isArray(history)) return [{ code: 'HISTORY_MALFORMED', detail: 'reviewHistory is not an array' }];
  if (history.length > MAX_REVIEW_HISTORY_EVENTS) return [{ code: 'HISTORY_TOO_LONG', detail: `the history has ${history.length} events; at most ${MAX_REVIEW_HISTORY_EVENTS} are supported` }];
  const ids = new Set<string>();
  let previous: ReviewEvent | null = null;
  let lastTime = -Infinity;
  const raised = new Map<string, string>(); // objectionRef -> reviewerId
  const resolved = new Set<string>();
  history.forEach((raw, index) => {
    if (!isRecord(raw)) return fail('HISTORY_MALFORMED', `event ${index} is not an object`);
    const allowed = raw.type === 'review' ? DECISION_KEYS : raw.type === 'objection_resolution' ? RESOLUTION_KEYS : null;
    if (!allowed) return fail('HISTORY_MALFORMED', `event ${index} has type ${JSON.stringify(raw.type)}`);
    const unknown = Object.keys(raw).filter((key) => !allowed.includes(key));
    const missing = allowed.filter((key) => !(key in raw));
    if (unknown.length > 0 || missing.length > 0) return fail('HISTORY_MALFORMED', `event ${index}: unsupported ${JSON.stringify(unknown)}, missing ${JSON.stringify(missing)}`);
    const event = raw as unknown as ReviewEvent;
    if (event.schema !== REVIEW_EVENT_SCHEMA) fail('HISTORY_MALFORMED', `event ${index} has schema ${JSON.stringify(event.schema)}`);
    if (typeof event.eventId !== 'string' || !EVENT_ID_PATTERN.test(event.eventId)) fail('HISTORY_EVENT_ID_INVALID', `event ${index} id ${JSON.stringify(event.eventId)} must match ${EVENT_ID_PATTERN}`);
    else if (ids.has(event.eventId)) fail('HISTORY_EVENT_ID_DUPLICATE', `event id ${event.eventId} appears twice`);
    else ids.add(event.eventId);
    if (event.sequence !== index + 1) fail('HISTORY_SEQUENCE_BROKEN', `event ${index} has sequence ${String(event.sequence)}, expected ${index + 1} (an event was removed, inserted or reordered)`);
    if (!parseCanonicalId(event.reviewerId).ok) fail('HISTORY_REVIEWER_ID_INVALID', `event ${index} reviewer id ${JSON.stringify(event.reviewerId)} is not canonical`);
    const time = parseStrictTimestamp(event.recordedAt);
    if (time === null) fail('HISTORY_TIME_INVALID', `event ${index} timestamp ${JSON.stringify(event.recordedAt)} is not a strict ISO-8601 date-time with an explicit zone (YYYY-MM-DDTHH:MM:SS[.fff]Z or +HH:MM)`);
    else if (time > options.now.getTime() || time < lastTime) fail('HISTORY_TIME_INVALID', `event ${index} timestamp ${JSON.stringify(event.recordedAt)} is in the future or earlier than the event before it`);
    else lastTime = time;
    if (typeof event.contentDigest !== 'string' || !/^[0-9a-f]{64}$/.test(event.contentDigest)) fail('HISTORY_MALFORMED', `event ${index} contentDigest is not a SHA-256 hex digest`);
    if ((previous ? previous.eventHash : null) !== event.previousEventHash) fail('HISTORY_CHAIN_BROKEN', `event ${index} does not follow the event before it`);
    const { eventHash, ...body } = event;
    if (hashOf(body as EventBody) !== eventHash) fail('HISTORY_HASH_MISMATCH', `event ${index} (${String(event.eventId)}) was edited after it was recorded`);
    if (event.type === 'review') {
      if (typeof event.note !== 'string') fail('HISTORY_MALFORMED', `event ${index} note must be a string`);
      if (!Array.isArray(event.objections)) fail('HISTORY_OBJECTION_INVALID', `event ${index} objections must be an array`);
      else {
        const inThisEvent = new Set<string>();
        event.objections.forEach((o, position) => {
          const where = `event ${index} objection ${position}`;
          if (!isRecord(o) || Object.keys(o).some((k) => k !== 'objectionId' && k !== 'text') || typeof o.objectionId !== 'string' || typeof o.text !== 'string' || o.text.trim().length === 0) {
            return fail('HISTORY_OBJECTION_INVALID', `${where} must be exactly { objectionId: string, text: non-empty string }`);
          }
          if (!OBJECTION_ID_PATTERN.test(o.objectionId)) return fail('HISTORY_OBJECTION_INVALID', `${where} id ${JSON.stringify(o.objectionId)} must match ${OBJECTION_ID_PATTERN}`);
          if (inThisEvent.has(o.objectionId)) return fail('HISTORY_OBJECTION_DUPLICATE', `${where}: id ${JSON.stringify(o.objectionId)} appears twice in ${String(event.eventId)}; one resolution could not tell them apart`);
          inThisEvent.add(o.objectionId);
          const ref = `${event.eventId}/${o.objectionId}`;
          if (raised.has(ref)) return fail('HISTORY_OBJECTION_DUPLICATE', `${where}: reference ${ref} already exists`);
          raised.set(ref, event.reviewerId);
        });
      }
    } else {
      if (typeof event.resolution !== 'string' || event.resolution.trim().length === 0) fail('HISTORY_MALFORMED', `event ${index} resolution must be a non-empty string`);
      const owner = typeof event.objectionRef === 'string' ? raised.get(event.objectionRef) : undefined;
      if (owner === undefined) fail('HISTORY_RESOLUTION_TARGET_MISSING', `event ${index} resolves ${JSON.stringify(event.objectionRef)}, which no earlier event raised`);
      else if (owner !== event.reviewerId) fail('HISTORY_RESOLUTION_BY_OTHER_REVIEWER', `event ${index}: only ${owner}, who raised the objection, may resolve it`);
      else if (resolved.has(event.objectionRef)) fail('HISTORY_RESOLUTION_REPEATED', `event ${index}: ${event.objectionRef} was already resolved`);
      else resolved.add(event.objectionRef);
    }
    previous = event;
  });
  const head = parseTrustedHead(options?.trustedHead);
  if (head.status === 'unavailable') {
    fail('HISTORY_HEAD_UNAVAILABLE', `the trusted history head could not be obtained (${head.reason}); an unanchored history is never accepted`);
  } else if (head.status === 'empty') {
    if (history.length !== 0) fail('HISTORY_HEAD_MISMATCH', `the trusted store has no events for this position but the record carries ${history.length}`);
  } else {
    const at = (history as ReviewEvent[])[head.sequence - 1] as ReviewEvent | undefined;
    if (!Number.isInteger(head.sequence) || head.sequence < 1 || !at || at.eventHash !== head.eventHash) {
      fail('HISTORY_HEAD_MISMATCH', 'the record does not contain the event the trusted store says is the latest (events were removed, replaced or the chain was rebuilt)');
    } else if (history.length !== head.sequence) {
      fail('HISTORY_HEAD_MISMATCH', `the record carries ${history.length - head.sequence} event(s) beyond the trusted head; events the trusted store has not committed never count`);
    }
  }
  return failures;
}

export type StandingFailureCode = 'REVIEWER_UNREGISTERED' | 'REVIEWER_IS_AUTHOR' | 'REVIEW_NOT_INDEPENDENT' | 'REVIEW_STALE' | 'REVIEW_NOT_APPROVED' | 'UNRESOLVED_OBJECTION' | 'NO_INDEPENDENT_APPROVAL';
export interface StandingFailure {
  code: StandingFailureCode;
  detail: string;
}

/**
 * Decides, from a VERIFIED history, whether the CURRENT content is approved.
 * AUTHORING/INTERNAL API: it takes the registry lookup as a parameter. Only `validateGradedPosition` binds the private
 * production registry.
 *  - Only a registered, canonical, non-author reviewer counts, and the author's id is compared with `sameOrConfusableIdentity`.
 *  - Each reviewer's LATEST review decision is their standing. A non-approval (changes requested, rejected) stays in force
 *    until that reviewer records a newer decision; editing the position does not clear it.
 *  - An approval counts only for the exact content digest it recorded.
 *  - Every objection ever raised blocks the position until the reviewer who raised it resolves it.
 */
export function evaluateStanding(
  history: readonly ReviewEvent[],
  context: { authorId: string; currentDigest: string; isRegistered: (reviewerId: string) => boolean },
): StandingFailure[] {
  const failures: StandingFailure[] = [];
  const fail = (code: StandingFailureCode, detail: string) => failures.push({ code, detail });
  const latest = new Map<string, ReviewDecisionEvent>();
  const openObjections = new Map<string, string>();
  const flagged = new Set<string>();
  for (const event of history) {
    if (!context.isRegistered(event.reviewerId) && !flagged.has(`u:${event.reviewerId}`)) {
      flagged.add(`u:${event.reviewerId}`);
      fail('REVIEWER_UNREGISTERED', `${event.reviewerId} is not a registered reviewer`);
    }
    if (sameOrConfusableIdentity(event.reviewerId, context.authorId) && !flagged.has(`a:${event.reviewerId}`)) {
      flagged.add(`a:${event.reviewerId}`);
      fail('REVIEWER_IS_AUTHOR', `${event.reviewerId} is, or cannot be told apart from, the author ${context.authorId}; the author cannot review their own position`);
    }
    if (event.type === 'review') {
      latest.set(event.reviewerId, event);
      if (event.independentOfAuthor !== true) fail('REVIEW_NOT_INDEPENDENT', `${event.reviewerId} did not attest independence in ${event.eventId}`);
      for (const objection of event.objections) openObjections.set(`${event.eventId}/${objection.objectionId}`, objection.text);
    } else {
      openObjections.delete(event.objectionRef);
    }
  }
  let qualifying = 0;
  for (const [reviewerId, event] of latest) {
    if (event.outcome !== 'approved') fail('REVIEW_NOT_APPROVED', `${reviewerId}'s latest decision is "${event.outcome}" (${event.eventId}); it stays in force until they record a newer decision`);
    else if (event.contentDigest !== context.currentDigest) fail('REVIEW_STALE', `${reviewerId}'s approval ${event.eventId} was of different content than the position as it now stands`);
    else if (context.isRegistered(reviewerId) && !sameOrConfusableIdentity(reviewerId, context.authorId) && event.independentOfAuthor === true) qualifying += 1;
  }
  for (const [ref, text] of openObjections) fail('UNRESOLVED_OBJECTION', `${ref}: ${text}`);
  if (qualifying === 0) fail('NO_INDEPENDENT_APPROVAL', 'no current, registered, independent approval is recorded');
  return failures;
}
