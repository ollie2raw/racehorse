# Ghost unlock grandfather marker: owner steps (2026-12-23)

Status: **NOT APPLIED. Nothing here has been run against any real database.** Tier C. Written for the owner; I never touch the database.
Related: `docs/audits/ghost-unlock-daily-fritz-design-2026-12-22.md`, PR #745 (Daily Fritz sets count toward the ghost unlock, flag
`GHOST_UNLOCK_DAILY_FRITZ`, off), `docs/ops/ghost-unlock-daily-owner-steps.md`.

## What this is, in plain language
Today the ghost unlock is a number: ranked games, plus (with the flag on) verified Daily Fritz sets. If the flag were ever turned off,
a player who unlocked only through Daily sets would lose the unlock. You ruled that an unlock must never be lost. This migration adds
one empty column, `profiles.ghost_unlocked_at`, where the server will later remember the moment a player first reached 5. It changes
nothing by itself: no code reads or writes it yet.

**Order that matters (do not skip):**
1. Apply this migration (steps 1 to 4 below).
2. Tell me. I then open the code pull request that writes and reads the marker (Tier C, flag still off, you read it first).
3. A Daily-only ghost device check (a player with 5 verified Daily sets and no ranked games opens Ghost setup, plays Ghost, and the
   screen and the match behave: not verified yet).
4. Only after 1 to 3, you may set `GHOST_UNLOCK_DAILY_FRITZ=true` on Render and restart (`/health` shows `liveRooms` 0 first).

## How the code behaves (for the owner's read)
- The marker is written lazily: only when a signed-in player's own `GET /api/ghost/unlock-progress` sees the count at 5 or more, with the flag
  on. A player who never opens Ghost setup while the flag is on gets no marker, and loses the unlock if the flag is later turned off.
- A transient failure reading the marker fails closed: the recount decides (never a false unlock) and the next read tries again.
- A failed marker write is retried on the next read; failures other than "column missing" log one short warning at most every 10 minutes.
- With the flag off the marker is neither read nor written.
- Optional hardening (a separate owner decision, not part of this change): a column-level revoke so signed-in players cannot update the
  column themselves. The existing own-row update policy has no column restriction.

## Safety
- One short transaction, safe to run twice, 3 second lock timeout (if it says `lock timeout`, nothing changed: run it again a minute later).
- Adds a nullable column with no default: no table rewrite, no value changes, every existing row reads null.
- A closing check inside the migration aborts everything if the column does not exist with the right type afterwards.
- Rollback file: `supabase/rollbacks/2026-12-23_profiles_ghost_unlocked_at.sql` (it deletes no player row, only the new column).
- Row-level security: the server writes the marker with the service role. If `profiles` lets a signed-in player update their own row, a
  player could set their own marker: that would unlock only their own practice opponent, which the client gate already allows them to
  bypass (the gate is client-side today), so it is not a new exposure; the code PR will say what the policy allows.

## Steps (Supabase dashboard, production project, SQL editor)
Pick a quiet time. Keep a text file for the outputs.

**1. Backup note (read-only).** There is nothing to copy for an added empty column. Record the row count to compare afterwards.
```sql
select count(*) as profiles_rows from public.profiles;
```

**2. Before (read-only).** Expect `column_exists` = `false`. If it already says `true`, stop: it is applied.
```sql
select exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'profiles' and column_name = 'ghost_unlocked_at'
) as column_exists;
```

**3. Apply.** Paste the whole contents of `supabase/migrations/2026-12-23_profiles_ghost_unlocked_at.sql` and run it. Success is
"Success. No rows returned".

**4. After (read-only).** Expect `column_exists` = `true`, `non_null_values` = 0, and `profiles_rows` equal to step 1.
```sql
select
  exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'profiles' and column_name = 'ghost_unlocked_at') as column_exists,
  (select count(*) from public.profiles where ghost_unlocked_at is not null) as non_null_values,
  (select count(*) from public.profiles) as profiles_rows;
```
Paste the three outputs back to me ("applied" plus the numbers). Never paste a password or key.

## Undo (only if you decide to back out)
Before the code PR has shipped nothing reads the column, so this is safe at any time. If marker values were already written, save them first:
```sql
create table public.profiles_ghost_unlocked_backup as
select id, ghost_unlocked_at from public.profiles where ghost_unlocked_at is not null;
alter table public.profiles_ghost_unlocked_backup enable row level security;
revoke all on public.profiles_ghost_unlocked_backup from anon, authenticated;
```
Then run `supabase/rollbacks/2026-12-23_profiles_ghost_unlocked_at.sql` (drops the column). To restore later: re-apply the migration, then
`update public.profiles p set ghost_unlocked_at = b.ghost_unlocked_at from public.profiles_ghost_unlocked_backup b where b.id = p.id;`.
Drop the backup table only when you are sure.
