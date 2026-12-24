# `matches` trust tiers and write path (design, 2026-12-23)

Lane L3 INTEGRITY-C. Evidence: `docs/audits/matches-trust-audit-2026-12-23.md`. Tier C (persistence, leaderboards).

## 1. Tiers

A tier is a property of a row, derived on the server at write time, never read from a request body.

| Tier | Meaning | Written by |
|---|---|---|
| `server_authoritative` | The server saw the game finish (room, both participants, scores came from live state) | `recordPublicOnlineMatch` (today) and, later, the rated Fritz/Ghost path of lane L1 |
| `server_verified_replay` | The server re-ran a submitted game against server-held state and it matched | reserved; lane L1 / Daily verifier. Counts as competitive |
| `self_reported` | A signed-in client claimed a result; the server validated shape and participants only | `recordUserMatch` (the `/api/stats/record-match` route) |

Competitive surfaces (per-mode and weekly leaderboards, friends board, public profile record and head-to-head,
public recent games, rivals, the streak shown beside a rating) count only `server_authoritative` and
`server_verified_replay`. Rating is already not derived from `matches`. A player's own private history (browser
read under row security) keeps showing every row; no label exists today and none is added here.

### Interface assumption for L1 (rated Fritz/Ghost authority)

The branch `feat/integrity-a-rated-fritz-authority` had no design document when this was written. Assumption:
when rated Fritz/Ghost games become server-authoritative, the server writes their `matches` row itself with the
same marker as W1 (`metadata.roomMatchId` today, `trust_tier = 'server_authoritative'` once the column exists).
Nothing in this lane writes a tier for Fritz/Ghost; until L1 lands, the per-mode `bot` board counts nothing under enforcement, because no server path writes those rows yet. If L1 uses a different marker, only
`competitiveMatchFilter()` in `server/src/stats/matchTrust.ts` changes.

## 2. Storage

Slice 1 (no migration, ships now): the tier is derived from one rule, used everywhere: a row is `server_authoritative` when
`(metadata->>'roomMatchId') is not null` (the server-set field also backing the unique index). The rule is a sound tier
signal only while clients cannot set that field, which needs both the metadata allowlist (section 3) and the closed insert
policy (section 4); the runbook order in section 8 follows from that.

Slice 2 (draft migration, owner applies): `2026-12-23_matches_trust_tier.sql` adds `trust_tier text not null default
'self_reported'` with a check (added NOT VALID, then validated), backfills rows by the same rule, and the filter later switches
to `trust_tier=in.(...)`. The rollback drops the column. Server code writes the column only after the owner confirms the
migration, so the server deploys before or after the SQL.

## 3. Metadata allowlist

On write (`recordUserMatch`): keep only `opponentType` (one of the three allowed values; the server sets it from the validated
body), `roomCode` (string, at most 32), `winnerSocketId` and `loserSocketId` (strings, at most 64). Every other key is dropped.
The 8 KiB cap stays as the outer bound. The server's own writer keeps its fixed three keys. On read: no consumer displays
metadata, so the read side is the filter above; a future consumer must use `sanitizeSelfReportedMetadata` in
`server/src/stats/matchTrust.ts` (same allowlist).

## 4. Closing client writes

Requirement: `matches` rows are written only by the server. The remaining direct insert policy (W3) has no app caller. Draft
migration `2026-12-23_matches_close_client_insert.sql` drops `matches_insert_participant`; both server writers use the service role
and are unaffected. `supabase/schema.sql` and `supabase/policy-manifest.json` change in a prepared follow-up merged immediately after
the migration is applied (runbook step 3), so re-running `schema.sql` never recreates the policy. The `/api/stats/record-match`
route stays for now (owner ruling) with the allowlist, tier `self_reported`, and its existing rate limit.

Validation already present and kept: participant is the caller, ids differ, scores are bounded integers, 8 KiB cap, both-ids online
claims need a server row. Idempotency for a one-sided claim relies on socket ids; a per-caller bound is slice 4.

## 5. Flag and rollout

`MATCHES_TRUST_MODE` (registered in `server/src/envSchema.ts`): `off`, `observe` (default when unset), `enforce`.

| Mode | Metadata write | Competitive reads |
|---|---|---|
| `off` | unchanged | unchanged |
| `observe` | unchanged; logs only (one aggregated summary line per 5 minutes: event count, key count, key names) | unchanged |
| `enforce` | restricted to the allowlist | `self_reported` rows excluded |

Rollback: set `off` (or `observe`) on the host and restart; no data change is involved. Rows written under `enforce` are plain rows.

### What changes for players under `enforce`

1. Games between a registered player and a guest exist only as one-sided self-reported rows: guest seat ids are not account ids, so
   the game-over path writes no row for them. Under `enforce` those games disappear from the public record, the weekly and friends
   boards, rivals and the streak next to a rating.
2. The public "recent games" list has no mode filter, so bot and practice entries also disappear from it.
3. The per-mode `bot` board counts nothing until a server path (lane L1) writes rows for rated Fritz/Ghost games.
4. A player's own stats page reads `matches` under row security with no tier filter, so a player's own record can be higher than the
   record others see.

Item 1 is the main cost of `enforce`. A small follow-up slice (6) would have the game-over path write a one-sided server row for a
registered-vs-guest game; owner decides whether to build it before `enforce`. Size the effect first with
`select count(*) from matches where mode='online' and (winner_user_id is null or loser_user_id is null);`.

## 6. Slices

| Slice | Content | Size | Status |
|---|---|---|---|
| 1 | Audit, design, flag, allowlist, competitive filter on R1-R7, aggregated observe log, tests incl. structural guard | S-M | this PR |
| 2 | `trust_tier` migration (draft), write the column, filter switches to the column | S | draft in this PR; code after owner applies |
| 3 | Close client insert (draft migration), prepared `schema.sql` + manifest follow-up, RLS test if the Postgres harness can express it | S | draft in this PR |
| 4 | Per-caller bound and one result per match for one-sided claims | S-M | after owner decision |
| 5 | Optional "unverified" label in the player's private history | S client (Tier B) | not started |
| 6 | Game-over path writes a server row for registered-vs-guest games | S-M | owner decision |

## 7. Lane L1 contract

Rows written by any other server path (rated Fritz/Ghost authority) must set the same field as the game-over path, or
`competitiveMatchFilter()` changes with it, otherwise they are invisible under `enforce`. `matchTrust.test.ts` pins the field the
game-over writer sets against the field the filter requires.

## 8. Owner runbook

Order matters: the filter is only as strong as the guarantee that clients cannot set the server field.

1. Run the read-only pre-check in the header of `2026-12-23_matches_trust_tier.sql`. `marked_one_sided` and `marked_no_room` must be zero; `marked_rooms_with_several_rows` must be zero or reviewed by hand; the twins list must be empty. Otherwise stop.
2. Read the live policy: `select policyname, cmd, qual, with_check from pg_policies where tablename='matches';` and keep the output (the rollback restores the 2026-09-05 text).
3. Apply `2026-12-23_matches_close_client_insert.sql`. Verify: the same `pg_policies` query shows only `matches_select_participant`. Then merge the draft follow-up PR #809 (it removes the policy from `schema.sql` and `policy-manifest.json`). Merge it ONLY after this step: the `Check RLS policy manifest against prod` job (`.github/workflows/security-posture.yml`) diffs the live policies against the manifest, so merging earlier would fail that job until the policy is dropped. `Migrations Apply Clean` is unaffected either way (it applies `schema.sql` first and then the migrations, so the close-insert migration drops what `schema.sql` creates). Confirm the manifest job is green after the merge.
4. Apply `2026-12-23_matches_trust_tier.sql` (validate runs as its own statement). Verify: `select trust_tier, count(*) from public.matches group by 1;` and that `server_authoritative` equals the marked count from the pre-check.
5. Deploy with `MATCHES_TRUST_MODE` unset or `observe` (owner ruling: the observe window is required). Verify: the server log shows the summary line `self-reported match metadata outside the allowlist (summary)` at most once per 5 minutes; a non-zero key count from the real client means the allowlist is too tight, so fix it before step 7. The weekly board is unchanged in this mode.
6. Size the guest effect with `select count(*) from matches where mode='online' and (winner_user_id is null or loser_user_id is null);` and decide on slice 6.
7. RE-RUN the pre-check immediately before flipping (rows written during observe can carry the field; `marked_one_sided` and `marked_no_room` must still be zero). Then set `MATCHES_TRUST_MODE=enforce` and restart. Verify with read-only requests: `GET /api/social/leaderboard?filter=weekly` (signed in) returns only players with server-written wins, and the count of rows with `trust_tier = 'self_reported'` no longer changes a board's totals. Rollback: set `MATCHES_TRUST_MODE=observe` and restart; no data changes.

## 9. Owner decisions

1. Build slice 6 before `enforce`, or accept that registered-vs-guest games drop out of competitive surfaces.
2. Whether the per-mode bot board may stay empty under `enforce` until L1 lands.
3. `/api/stats/record-match`: kept for now (owner ruling); revisit after slice 4.
