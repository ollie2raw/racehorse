import { checkCanonicalPositionCertificate, type CanonicalPositionCertificateV1 } from './canonicalPosition.ts';
import { buildClaims, evaluateOwnTurn, projectPlayerView, type ClaimId } from './exactFactEvaluator.ts';
import {
  GRADED_POSITION_SCHEMA,
  reviewContent,
  reviewContentDigest,
  tileMentions,
  validateAndSnapshot,
  type SnapshotValidation,
  type CopyLine,
  type GateFailure,
  type GateFailureCode,
  type GateResult,
  type GradedPositionRecord,
} from './positionReviewGate.internal.ts';
import { isRegisteredReviewer } from './reviewerRegistry.ts';
import { lookupTrustedHead } from './trustedHistoryHead.ts';

/**
 * PUBLIC review gate. A graded position may be served only if `validateGradedPosition(record).ok`.
 *
 * It takes NO registry, NO clock and NO history head: reviewers are looked up in the private, empty, frozen production registry
 * (`reviewerRegistry.ts`), the history head comes from `trustedHistoryHead.ts` (which today is always unavailable, so
 * nothing can be approved) and time is the real time. There is no argument through which a caller can nominate a reviewer.
 * (The rules themselves live in `positionReviewGate.internal.ts`, which tests drive with a synthetic registry.)
 */
export type { CopyLine, GateFailure, GateFailureCode, GateResult, GradedPositionRecord };
export { GRADED_POSITION_SCHEMA, reviewContent, reviewContentDigest, tileMentions };

const PRODUCTION_DEPENDENCIES = () => ({ now: new Date(), isRegistered: isRegisteredReviewer, lookupTrustedHead });

export function validateGradedPosition(record: unknown): GateResult {
  return validateAndSnapshot(record, PRODUCTION_DEPENDENCIES()).result;
}

/**
 * Like `validateGradedPosition`, but also returns the exact frozen snapshot that was validated (null unless approved),
 * so a caller that needs the content builds from the snapshot and never re-reads the original. Same single argument,
 * same private registry, same trusted-head lookup.
 */
export function validateGradedPositionWithSnapshot(record: unknown): SnapshotValidation {
  return validateAndSnapshot(record, PRODUCTION_DEPENDENCIES());
}

/** An unreviewed record for a certified position. It cannot pass the gate until real, registered reviewers add events. */
export function draftGradedPosition(input: {
  certificate: CanonicalPositionCertificateV1;
  authorId: string;
  claims: Array<{ id: ClaimId; subject: string }>;
  copy: CopyLine[];
}): GradedPositionRecord {
  const check = checkCanonicalPositionCertificate(structuredClone(input.certificate));
  if (!check.ok || !check.replayed) throw new Error(`cannot draft ${String(input.certificate?.positionId)}: certificate is invalid (${check.failures.map((f) => f.code).join(', ')})`);
  const evaluation = evaluateOwnTurn(check.replayed, input.certificate.viewerId);
  return {
    schema: GRADED_POSITION_SCHEMA,
    positionId: input.certificate.positionId,
    authorId: input.authorId,
    certificate: input.certificate,
    evaluatorClaims: buildClaims(evaluation),
    supportedClaims: input.claims,
    playerView: projectPlayerView(check.replayed, input.certificate.viewerId),
    copy: input.copy,
    reviewHistory: [],
  };
}
