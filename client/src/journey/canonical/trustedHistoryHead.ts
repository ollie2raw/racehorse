import type { TrustedHeadLookup } from './reviewHistory.ts';

/**
 * TRUSTED HISTORY HEAD: the contract, and the fact that nothing implements it yet.
 *
 * WHY. A review history is a hash chain with no secret. Anyone who can write the record can delete the last events, or
 * rebuild a whole forged chain, and the chain still verifies. The only defence is an authority the record's editor cannot
 * write. Passing a head as an ARGUMENT proves nothing: a caller who can forge the record can forge the argument. So the
 * authority must be a component the gate itself consults.
 *
 * STATUS. No such component exists. `lookupTrustedHead` below ALWAYS answers `unavailable`, and verification treats
 * `unavailable` (and any answer that is not EXACTLY one of the three documented shapes, including a Promise) as a
 * failure, HISTORY_HEAD_UNAVAILABLE, never as "skip the check". This module is deliberately not a local fake: it stores,
 * caches and accepts nothing. Until it is replaced, the production gate cannot approve any position. That is intended,
 * and it is the same state the empty reviewer registry already enforces.
 *
 * ---------------------------------------------------------------------------------------------------------------------
 * CONTRACT FOR THE FUTURE REVIEW SERVICE (a design requirement, not code in this repository)
 * ---------------------------------------------------------------------------------------------------------------------
 * A. ONE ATOMIC TRANSACTION. Appending an event and advancing the head are a single database transaction. There is no
 *    supported ordering of two separate commits and no recovery job that "completes" a head later.
 *      1. BEGIN one transaction (SERIALIZABLE, or READ COMMITTED with the row lock in step 2).
 *      2. Read the position's head row and lock it (SELECT ... FOR UPDATE) or rely on serializable concurrency control.
 *      3. Verify the submitted event is exactly sequence = head.sequence + 1 with previous_event_hash = head.event_hash.
 *         For a position with no head row, the submitted event must be sequence 1 with previous_event_hash NULL.
 *      4. INSERT the event.
 *      5. Advance the head with a compare-and-swap:
 *           UPDATE heads SET sequence = n+1, event_hash = h' WHERE position_id = $1 AND sequence = n AND event_hash = h
 *         For the FIRST event the head row is INSERTed instead, and that insert must fail if a head already exists.
 *      6. If the head update affects zero rows (or the first-event insert conflicts), ROLLBACK the entire transaction:
 *         the event insert is undone with it.
 *      7. COMMIT both changes together, or neither.
 * B. DATABASE CONSTRAINTS.
 *      - UNIQUE (position_id, sequence) on events, and UNIQUE (event_id).
 *      - The events table is append-only: the service role has no UPDATE and no DELETE permission on it.
 *      - The head row is writable only through the transaction above.
 * C. SERVER-AUTHORITATIVE FIELDS. The service generates the event hash, the timestamp (database time, never the client's
 *    `recordedAt`), the sequence number and the content digest. A client-submitted digest, hash, sequence or timestamp is
 *    never authoritative. The service computes the digest from the position content it stores, so a reviewer approves
 *    exactly what is stored.
 * D. IDEMPOTENCY. Each submission carries a request id; UNIQUE (position_id, request_id). A retry after a lost response
 *    returns the originally stored event instead of appending a second one or failing.
 * E. IDENTITY. The reviewer id comes from the authenticated session, never from the request body. The author id comes
 *    from server-side position metadata, never from the record's self-declared `authorId`. Reviewer independence (not the
 *    author, not confusable with the author, registered) is enforced at write time, not only when serving.
 * F. THE BROWSER IS NEVER THE TRUST ANCHOR. Code and data in a user's browser can be altered by that user. The gate, the
 *    head lookup and the payload builder must run on the server (or the client must verify a short-lived, server-signed
 *    authorization). A head or an approval produced client-side establishes nothing.
 * G. SERVE-TIME CHECK. The gate consults the authoritative store each time it authorises serving a position, or checks a
 *    short-lived server-signed authorization that was issued from such a consultation. An approval observed once is not
 *    approval forever.
 * H. THE HISTORY LIVES IN THE STORE. The authoritative event history is the events table, not a history embedded in a
 *    client-submitted record. The embedded `reviewHistory` is a convenience copy that is compared with the store, never
 *    trusted over it. (Preferred end state: the gate reads the events itself and the record carries no history.)
 * I. KEYING. The head and the events are keyed by the CERTIFIED position id, which the gate has already required to equal
 *    the record's `positionId` (POSITION_ID_MISMATCH). `lookupTrustedHead` receives that id and nothing the caller chose.
 * J. MISMATCH. If the record's history does not end at the authoritative head (shorter, longer, a different event, a
 *    rebuilt chain), the position is NOT approved (HISTORY_HEAD_MISMATCH), the mismatch is logged for a human, and nothing
 *    repairs it automatically. The record is replaced from the store, never the other way round.
 * K. UNAVAILABILITY. A store that cannot be reached, a timeout, an exception, a missing row for a position that has events,
 *    or an answer that is not exactly a documented shape is `unavailable`, which fails verification. There is no fallback
 *    to an unanchored check. A position that has genuinely never been reviewed answers `empty`, which matches only an
 *    empty history.
 * L. ASYNCHRONOUS API. Real storage is asynchronous, so the production validator will have to return a Promise and every
 *    caller must `await` it. Today the lookup is synchronous. If a Promise is passed where this synchronous interface is
 *    expected, it is NOT an answer: `parseTrustedHead` rejects it (as it rejects any thenable or non-plain object), so a
 *    forgotten `await` fails closed instead of being read as "no problem".
 *
 * What must exist before the first reviewer is registered: items A to L above as a running service, authenticated
 * reviewer sessions, the registry entry itself as a founder-reviewed change, and an identified independent human reviewer.
 *
 * Not solved even then: a reviewer who is genuinely bad, an operator with write access to both the store and the registry,
 * and the same certified content being offered under a different position id (it needs its own review, because the
 * digest includes the id; detecting duplicates needs a content-addressed identity in the service).
 */
export function lookupTrustedHead(positionId: string): TrustedHeadLookup {
  void positionId;
  return { status: 'unavailable', reason: 'no trusted history store is configured in this build' };
}
