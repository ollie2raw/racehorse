import { validateGradedPositionWithSnapshot, type GateFailureCode } from './positionReviewGate.ts';
import { buildPlayerPayloadUnchecked, PLAYER_PAYLOAD_SCHEMA, type PlayerPayloadV1 } from './playerPayload.internal.ts';

export { PLAYER_PAYLOAD_SCHEMA };
export type { PlayerPayloadV1 };

/** A refusal carries failure CODES only. Details are authoring diagnostics (some echo certificate content) and never leave the gate. */
export type PlayerPayloadResult = { ok: true; payload: PlayerPayloadV1 } | { ok: false; failureCodes: GateFailureCode[] };

/**
 * The only way to obtain a player payload. The record must pass the production gate (so with the registry empty, none can).
 * The payload type is distinct from the authoring record and holds no certificate, deck, pile order, dead-tile identity,
 * opponent rack or replay state. It is not wired into any Journey screen in this phase.
 */
export function toPlayerPayload(record: unknown): PlayerPayloadResult {
  // One snapshot: validated, then built from. The original `record` is never read again after this call returns.
  const { result, snapshot } = validateGradedPositionWithSnapshot(record);
  if (!result.ok || snapshot === null) return { ok: false, failureCodes: [...new Set(result.failures.map((f) => f.code))] };
  return { ok: true, payload: buildPlayerPayloadUnchecked(snapshot) };
}
