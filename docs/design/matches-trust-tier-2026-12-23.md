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

Slice 1 (no migration, ships now): the tier is derived from the existing server-only marker. The marker is a
tier signal only while it is server-only, so slice 1 also restricts client metadata to an allowlist (section 3).

Slice 2 (draft migration, owner applies): `supabase/migrations/2026-12-23_matches_trust_tier.sql` adds
`trust_tier text not null default 'self_reported'` with a check on the three values, backfills rows that carry the
marker to `server_authoritative`, and replaces the marker filter with `trust_tier=in.(...)`. The rollback file
drops the column. Server code writes the column only after the owner confirms the migration (a second flag state),
so the server deploys before or after the SQL.

## 3. Metadata allowlist

On write (`recordUserMatch`): keep only `opponentType` (one of the three allowed values; the server sets it from
the validated body), `roomCode` (string, at most 32), `winnerSocketId` and `loserSocketId` (strings, at most 64).
Every other key is dropped and counted. The 8 KiB cap stays as the outer bound. The server's own writer keeps its
fixed three keys. On read: no consumer displays metadata, so the read side is the filter above, not a field strip;
if a consumer is added it must go through `sanitizeStoredMetadata` in `matchTrust.ts` (same allowlist).

## 4. Closing client writes

Requirement: `matches` rows are written only by the server. The remaining direct insert policy (W3) has no app caller. Draft migration
`2026-12-23_matches_close_client_insert.sql` drops `matches_insert_participant`; both server writers use the
service role and are unaffected. `supabase/policy-manifest.json` and `schema.sql` change in the same slice 3. The
`/api/stats/record-match` route stays (it is the one client write path) with the allowlist, tier `self_reported`,
and its existing rate limit. Whether to remove the route entirely is an owner decision (section 6).

Server-side validation already present and kept: participant is the caller, ids differ, scores are bounded
integers, 8 KiB cap, both-ids online claims need a server row. Idempotency for the one-sided claim relies on
socket ids; slice 3 adds a per-caller bound as noted in the slice list.

## 5. Flag and rollout

`MATCHES_TRUST_MODE` (registered in `server/src/envSchema.ts`): `off`, `observe` (default when unset), `enforce`.

| Mode | Metadata write | Competitive reads |
|---|---|---|
| `off` | unchanged | unchanged |
| `observe` | unchanged; logs and counts how many keys the allowlist would strip | unchanged |
| `enforce` | stripped | `self_reported` rows excluded |

Rollout: deploy in `observe`; read the strip counts for a few days (a non-zero count from the real client would
mean the allowlist is too tight); then set `enforce`. Rollback: set `off` (or `observe`) on the host and restart;
no data change is involved, so rollback is instant and lossless. Rows written under `enforce` are plain rows.

## 6. Slices

| Slice | Content | Size | Status |
|---|---|---|---|
| 1 | Audit, design, flag, metadata allowlist, competitive read filter on R1-R7, failing-first tests, structural guard test | S-M | this PR |
| 2 | Migration draft for `trust_tier`, write the column, filter switches to the column | S | draft in this PR, owner applies, code follows |
| 3 | Draft migration dropping the client insert policy, `schema.sql` and policy manifest, an RLS test if the Postgres harness can express it | S | draft in this PR, owner applies |
| 4 | Per-caller bound and one-result-per-match for one-sided claims, or removing the route | S-M | after owner decision |
| 5 | Optional "unverified" label in the player's private history | S client (Tier B) | not started |

## 7. Owner decisions

1. Flip `MATCHES_TRUST_MODE` to `enforce` after the observe window; accepting that the per-mode bot board counts nothing until L1 writes authoritative rows.
2. Apply the two draft migrations (and run the read-only check for reserved keys in existing rows first).
3. Keep or remove `/api/stats/record-match` (nothing legitimate depends on it once guests carry ids).
