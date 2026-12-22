import { CANONICAL_POSITION_SCHEMA } from './canonicalPosition.ts';
import { EVALUATOR_GRAMMAR_VERSION, type PlayerView } from './exactFactEvaluator.ts';
import { deepFreeze } from './safeSnapshot.ts';
import { GRADED_POSITION_SCHEMA, REVIEW_GATE_VERSION, type GradedPositionRecord } from './positionReviewGate.internal.ts';

/**
 * INTERNAL: builds the player-safe payload from a record WITHOUT consulting the gate. It reads only the fields below,
 * so it cannot carry hidden information, but it also cannot tell whether the record is approved. Production code uses
 * `toPlayerPayload` in `playerPayload.ts`, which refuses unapproved records. Import-scan tested.
 */
export const PLAYER_PAYLOAD_SCHEMA = 'racehorse.player-payload/v1' as const;

export interface PlayerPayloadClaim {
  /** `${claimId}#${subject}` */
  claimRef: string;
  id: string;
  text: string;
}

export type PlayerPayloadCopyLine = { kind: 'fact'; text: string; claimRefs: string[] } | { kind: 'narrative'; text: string };

/** Everything the player experience needs, and nothing else. There is deliberately no field for a certificate, a deck, a pile, an opponent rack or replay state. */
export interface PlayerPayloadV1 {
  schema: typeof PLAYER_PAYLOAD_SCHEMA;
  positionId: string;
  versions: { record: string; certificate: string; grammar: string; gate: string };
  view: PlayerView;
  claims: PlayerPayloadClaim[];
  copy: PlayerPayloadCopyLine[];
}

export function buildPlayerPayloadUnchecked(record: Readonly<GradedPositionRecord>): PlayerPayloadV1 {
  const textByRef = new Map(record.evaluatorClaims.map((claim) => [`${claim.id}#${claim.subject}`, claim.text]));
  const claims: PlayerPayloadClaim[] = [];
  for (const graded of record.supportedClaims) {
    const claimRef = `${graded.id}#${graded.subject}`;
    const text = textByRef.get(claimRef);
    if (text !== undefined) claims.push({ claimRef, id: graded.id, text });
  }
  return deepFreeze({
    schema: PLAYER_PAYLOAD_SCHEMA,
    positionId: record.positionId,
    versions: { record: GRADED_POSITION_SCHEMA, certificate: CANONICAL_POSITION_SCHEMA, grammar: EVALUATOR_GRAMMAR_VERSION, gate: REVIEW_GATE_VERSION },
    view: structuredClone(record.playerView) as PlayerView,
    claims,
    copy: record.copy.map((line) => (line.kind === 'fact' ? { kind: 'fact' as const, text: line.text, claimRefs: [...line.claimIds] } : { kind: 'narrative' as const, text: line.text })),
  });
}
