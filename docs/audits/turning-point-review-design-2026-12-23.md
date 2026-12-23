# Fritz turning-point review: design and honest verdict (2026-12-23)

Question: after a Daily Fritz or Solo (Play vs Fritz) game, can the app show the single biggest swing move with a plain-language why, using only data the review already computes? Verdict: **not as a new client-only card today.** Solo already has the closest honest thing; Daily Fritz has no data path on its result card. Nothing was built, per the honesty rule.

## What exists (checked in code)

- **Solo (Play vs Fritz).** `client/src/training/pivotalReview/pivotalTurnSelector.ts` (`selectPivotalTurns`) already picks the player's decisions with the largest `evaluation.loss.expectedPointDifferential` (best move minus played move, from `ReviewEvaluationV1` in `packages/game-core/src/reviewContracts.ts`), keeps only scorable ones, breaks ties by move number, and shows up to three in `PivotalTurnReviewCard` / `PivotalReviewSummary` via `usePostGamePivotalReview` and `BotPivotalReviewPortal`. A "single biggest" is `count: 1` of this selector: a new selector would duplicate it.
- **Data is a per-decision loss, not a game swing.** The evaluations hold expected point loss of the played move versus the best one (with intervals and a `partial` flag). There is no per-move win-probability or running advantage series in the review contract, and nothing for the opponent's moves. So "where you pulled ahead" (a favourable swing) and "the move the game swung most against you" in the sense of lead change cannot be computed from existing fields. Only "your costliest decision" can, and `client/src/modules/review/costliestDecision.ts` already exists for that.
- **Daily Fritz.** `postGameReviewPolicy.ts` marks Daily Fritz structurally excluded from the result overlay (`POST_GAME_REVIEW_DEFERRED_DAILY_FRITZ = true`). Its review is reachable only from the Games page (`dfz:<attempt>:<game>` saved game), and the finished-set card offers just "Review games" (DF-5, `docs/daily-fritz-review-design.md`). The result card holds no evaluations.

## What is missing

1. Evaluations arrive only from the server review job, which answers "unavailable" unless `REVIEW_SWEEP_ENABLED` is true (kill switch from the 2026-09 outages). Whether it is on in production is not verified here; `/health` reports `reviewSweep`.
2. Daily Fritz reviews also need `DF_HAND_RECORDS_ENABLED` plus the migration `2026-11-02_daily_fritz_hand_records.sql`, which the owner must apply (not applied as far as the docs say; not verified). Without stored transcripts a finished Daily game cannot be rebuilt.
3. Daily Fritz result surfaces have no analysis hook. Adding one means a fetch of the saved game plus a review job on the set-final card, which the old policy comment says fights the overlay flow.
4. iOS hides review unless `VITE_ENABLE_REVIEW=true` (D3, #588), so a card there would be invisible on native anyway.

## Smallest honest path

- **Solo:** no new work, or a cosmetic change: lead the existing pivotal summary with its first candidate worded as "your costliest move" using `loss.expectedPointDifferential`. Tier B, about half a day, no new flag (reuses the review gating).
- **Daily Fritz:** (a) owner applies the DF-2 migration and enables `DF_HAND_RECORDS_ENABLED`; (b) after a set ends, the finished-set card (not the interstitial) loads the saved game's analysis if a saved review exists and shows the single costliest decision from the same selector, hidden while pending, unavailable or null. Tier B client-only once (a) is done (the server already serves the record and the review); about 1 to 1.5 days. Kill switch: existing `REVIEW_SWEEP_ENABLED` and `DF_HAND_RECORDS_ENABLED`; rollback is turning them off, which hides the card.
- A true "swing" (lead change, favourable moment) would need a per-ply value series in the review contract: Tier C, not recommended before launch.

## Risks

- Calling a loss number a "swing" overstates it; copy must say "costliest move" and give the real point figure only.
- Partial evaluations (`partial: true`) must not be named; the existing selector's scorable filter already handles this.
- Hidden information: "best move" is best against what the player could know (plan principle 6); copy must keep that caveat.
- Showing it only when review is on means most Daily players see nothing until the flags and migration are in place.

## Owner questions

1. Is `REVIEW_SWEEP_ENABLED` on in production, and is the Daily Fritz hand-records migration applied with `DF_HAND_RECORDS_ENABLED` on? Without both, Daily Fritz can never show this.
2. Is "your costliest move" (largest expected point loss) acceptable wording instead of "turning point" / "where you pulled ahead"?
3. Should this wait until after launch (P2 under `docs/LAUNCH_V1.md`)? It is not a P0 or P1 blocker.

Tier: A (this document only).
