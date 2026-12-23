# Daily Fritz: "Your costliest move" (Tier B, behind a flag, OFF by default)

Built from `docs/audits/turning-point-review-design-2026-12-23.md` after the owner ruled that the feature is called "costliest move".
Client presentation and derivation only: no server change, no persistence, no rules, rating or verifier change.

## Flag

`VITE_DAILY_FRITZ_COSTLIEST_MOVE` (build time, Vercel env). On only when exactly `true`; unset or anything else renders nothing and never loads the card's
chunk. Parsed in `client/src/config/dailyFritzCostliestMove.ts`. Rollback: unset the variable and redeploy, or revert the PR.

It needs what the saved-game review already needs (the card is only reachable through it): the owner has applied `2026-11-02_daily_fritz_hand_records.sql`,
`DF_HAND_RECORDS_ENABLED` is on, `REVIEW_SWEEP_ENABLED` is on, and the game was played after the records were kept. If any of that is missing the review does not open, so the card is not shown.

## Where it shows

On the summary shown when a saved Daily Fritz game is opened for review (Games page, or the finished-set card's "Review games"), under the accuracy stats, above "Review Game".
One card per game. A set of several games shows one card per game as each is opened; a single set-level card is not built.

## What "cost" means (`client/src/dailyFritz/costliestMove.ts`)

- Cost = `evaluation.loss.expectedPointDifferential` of the review engine: the expected point difference the review's best move would have kept compared with the move played,
  from the review's own node-budget search, rounded to whole points. It is not a win probability and not a lead change ("swing").
- The costliest move is the player's decision with the largest cost among decisions the review could really score. Forced moves, forced draws and passes, heuristic estimates and
  unavailable decisions are never candidates. Ties go to the earlier move. Deterministic: same review data, same card.
- Below 5 points (the same floor Play vs Fritz uses) nothing is named. A decision whose played and better actions are identical is never named.
- The card appears only when the review is fully resolved (nothing pending, estimated or unavailable): with decisions missing, a larger loss could be hiding among them, so it shows nothing rather than guess.
- Hidden information: the card runs no analysis of its own. It reads evaluations the review already produced after the game, which judge each decision from the position the player could see at the time (hidden tiles are sampled, not read). Nothing is fed back to a live game or to the bot, whose policy is untouched.

## Wording

"Your costliest move: hand 2, move 5", the board before the move, "You played ...", "A better move ...", "It cost about N points", and a caveat that it is an estimate. No tier or strength claim
(`dailyFritzCopy.noStrengthClaims.test.tsx` scans the new Daily files; `CostliestMoveCard.copy.test.tsx` checks the rendered text), no percentages, no "blunder" label, no "turning point".

## Built now (Tier B) and not built (needs the owner)

Built: the flag, the derivation, the lazy card, the gate, tests, screenshots (`docs/polish-audit/fixes/costliest-move/`).

Not built (Tier C or owner action): a per-ply value series or a true "swing" metric (review contract change); a set-level card on the finished-set screen (needs fetching and reviewing every game of the set);
storing the costliest move on the server or in the saved review; any change to the Daily verifier, ratings or rules; enabling the flag in production; applying the hand-records migration or turning on `DF_HAND_RECORDS_ENABLED` / `REVIEW_SWEEP_ENABLED` if they are not already on.
