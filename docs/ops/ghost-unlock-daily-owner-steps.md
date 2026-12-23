# Ghost unlock counts Daily Fritz: owner steps (2026-12-22)

Status: nothing here has been applied. The code ships with `GHOST_UNLOCK_DAILY_FRITZ` off. No database was touched.

## 1. Turning it on (owner, after reading the PR)
1. Deploy the server and client from the merged PR. With the flag off, nothing changes for players.
2. Set `GHOST_UNLOCK_DAILY_FRITZ=true` on the server host and restart. Check `GET /api/ghost/unlock-progress` while signed in:
   `sources.daily` is a number, not `null`.
3. Rollback: unset the flag and restart. Counts return to the ranked count.

## 2. Decision: remember who unlocked (grandfathering)
There is no existing durable "ghost unlocked" fact to reuse: a `ghost_profiles` row exists for any player with a ranked game, so it
does not show an unlock, and `profiles` has no free-form column. So the PR ships without a marker, and turning the flag off re-locks
a player whose unlock came only from Daily sets.

Proposed marker, if the owner wants players never to re-lock: a nullable column `profiles.ghost_unlocked_at timestamptz`, set once
(`where ghost_unlocked_at is null`) by the unlock-progress read when `counted >= 5` with the flag on, best-effort (a failed write never
blocks the read), and treated as `counted = 5` whatever the recount says (read only while the flag is on; with the flag off the marker is ignored). It is an additive migration and must be applied BEFORE the server
code that writes it.

The migration, when the owner decides, follows the repo convention. Sketch only, not runnable as written:
- BACKUP: nothing to back up for an added nullable column; record the `profiles` row count.
- BEFORE: confirm the column does not exist, and note the row count.
- MIGRATION: add the nullable column.
- AFTER: confirm the column exists, every value is null, and the row count is unchanged.
- UNDO: drop the column (safe while no code reads it; remove the code first).

## 3. Not decided here
Whether Daily sets should also train the ghost (the design recommends count only for now).
