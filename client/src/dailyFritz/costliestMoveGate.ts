import type { PlayerDecisionLedgerSummary } from '../modules/review/reviewDecisionAccounting';

/**
 * The card names the costliest of the player's decisions, which is only true when every decision has been resolved: with some still pending,
 * estimated or unavailable, a larger loss could be hiding among them. So the card waits for a fully resolved review and otherwise shows nothing.
 */
export function isCostliestMoveAnalysisComplete(input: {
  ledger: PlayerDecisionLedgerSummary | null | undefined;
  reviewUnavailable: boolean;
  batchDone: boolean;
}): boolean {
  const { ledger } = input;
  if (!ledger || input.reviewUnavailable || !input.batchDone) return false;
  return ledger.pendingCount === 0
    && ledger.estimateCount === 0
    && ledger.unavailableCount === 0
    && ledger.scoredCount + ledger.forcedCount === ledger.totalDecisions;
}
