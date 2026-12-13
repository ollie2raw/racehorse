/**
 * Single in-process terminal-outcome claim for a match.
 *
 * A match ends exactly once: either its normal game over is finalized, or one forfeit (manual
 * leave, missed turns, disconnect final grace) is. Whichever path reaches this module first takes
 * the claim SYNCHRONOUSLY (no await between the guard and the claim), and every other path sees it
 * and does nothing. The order is therefore decided by the single-threaded event loop, never by
 * whichever database write happens to land first.
 *
 * The claim is keyed by `room.matchId`. A rematch / restart assigns a new matchId
 * (resetRoomEventLog), so a stale claim from a previous match can never block the next one and
 * nothing needs to be reset explicitly.
 *
 * It is deliberately NOT persisted. After a restart the durable owners of "this match is over"
 * are the persisted `abandonedAt` / `completionPending` / `gameOver` fields, which the existing
 * guards and terminalCompletionRecovery already honour; replay does not need the claim.
 *
 * Cross-instance: this is a per-process mutex only. See roomForfeit.ts for what holds across
 * instances (the fenced write-ahead intent plus ranked-row idempotency).
 */
import type { Room } from '../rooms';
import { emitMpAuthorityFunnel } from './mpAuthorityTelemetry';
import { childLogger } from '../logger';

const log = childLogger('terminal-outcome-claim');

export type TerminalOutcomeKind = 'game_over' | 'forfeit';

export type TerminalOutcomeClaim = {
  matchId: string;
  kind: TerminalOutcomeKind;
  /** game_over: 'normal'. forfeit: 'manual' | 'disconnect_timeout' | 'missed_turns'. */
  reason: string;
  at: string;
};

export type ClaimResult =
  | { claimed: true; claim: TerminalOutcomeClaim }
  | { claimed: false; held: TerminalOutcomeClaim };

/** The claim for the room's CURRENT match, or null (a claim for an earlier match is ignored). */
export function getTerminalOutcomeClaim(room: Room): TerminalOutcomeClaim | null {
  const claim = room.terminalOutcomeClaim;
  return claim && claim.matchId === room.matchId ? claim : null;
}

/** Synchronous: takes the claim if the current match has none. Never awaits. */
export function claimTerminalOutcome(
  room: Room,
  kind: TerminalOutcomeKind,
  reason: string,
): ClaimResult {
  const held = getTerminalOutcomeClaim(room);
  if (held) return { claimed: false, held };
  const claim: TerminalOutcomeClaim = {
    matchId: room.matchId,
    kind,
    reason,
    at: new Date().toISOString(),
  };
  room.terminalOutcomeClaim = claim;
  return { claimed: true, claim };
}

/** Rolls back a claim this caller took (aborted before anything terminal became durable/visible). */
export function releaseTerminalOutcomeClaim(room: Room, claim: TerminalOutcomeClaim): void {
  if (room.terminalOutcomeClaim === claim) {
    room.terminalOutcomeClaim = undefined;
  }
}

/** Authority telemetry for a terminal path that lost the race and did nothing. */
export function emitTerminalClaimRefused(
  room: Room,
  attempted: { kind: TerminalOutcomeKind; reason: string },
  why: string,
  held?: TerminalOutcomeClaim | null,
): void {
  const heldNow = held ?? getTerminalOutcomeClaim(room);
  log.info(
    { roomCode: room.code, matchId: room.matchId, attempted, why, held: heldNow },
    'terminal outcome refused: another terminal path owns this match',
  );
  emitMpAuthorityFunnel('private_terminal_claim_refused', {
    roomCode: room.code,
    sequence: room.state?.sequence ?? null,
    extra: {
      matchId: room.matchId,
      attemptedKind: attempted.kind,
      attemptedReason: attempted.reason,
      why,
      heldKind: heldNow?.kind ?? null,
      heldReason: heldNow?.reason ?? null,
    },
  });
}
