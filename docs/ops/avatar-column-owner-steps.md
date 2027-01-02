# Character avatar column: owner steps

Status: **NOT APPLIED. Nothing here has been run against any real database.** Tier C.

## What this is, in plain language
Players will be able to pick a character icon that shows instead of their initials. This adds one empty column, `profiles.avatar_id`,
to remember the pick. It changes nothing by itself: no player sees anything until the app is built with `VITE_ENABLE_AVATARS=true`.

**Order that matters:**
1. Apply this migration (steps 1 to 3 below).
2. Only then, and only once the art has shipped in the app, set `VITE_ENABLE_AVATARS=true` for the app build.

## Safety
- One short transaction, safe to run twice, 3 second lock timeout (`lock timeout` means nothing changed: run it again a minute later).
- Adds a nullable column with no default: no table rewrite, no value changes.
- A signed-in player can write only their own row (the existing own-row policy). Guests cannot set a character.

## Steps (Supabase dashboard, production project, SQL editor)

**1. Before (read-only).** Expect `column_exists` = `false` (if `true`, stop: it is already applied), `row_security_on` =
`true` and `update_rules` naming only an own-row rule, `(id = auth.uid())` or the same with a `select`. Anything else: stop and send it back.
```sql
select exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'profiles' and column_name = 'avatar_id'
) as column_exists,
(select relrowsecurity from pg_class where oid = 'public.profiles'::regclass) as row_security_on,
(select string_agg(policyname || ': ' || coalesce(qual, '(none)'), '; ') from pg_policies
  where schemaname = 'public' and tablename = 'profiles' and cmd in ('UPDATE', 'ALL')) as update_rules,
(select count(*) from public.profiles) as profiles_rows;
```

**2. Apply.** Paste the whole contents of `supabase/migrations/2027-01-02_profiles_avatar_id.sql` and run it. Success is
"Success. No rows returned".

**3. Verify (read-only).** Expect `player_can_write_avatar` = `true`, `player_can_write_rating` = `false`, `guard_triggers` = 1,
`picks` = 0, and `profiles_rows` equal to step 1.
```sql
select
  has_column_privilege('authenticated', 'public.profiles', 'avatar_id', 'update') as player_can_write_avatar,
  has_column_privilege('authenticated', 'public.profiles', 'glicko_rating', 'update') as player_can_write_rating,
  (select count(*) from pg_trigger where tgrelid = 'public.profiles'::regclass and tgname = 'profiles_avatar_guard') as guard_triggers,
  (select count(*) from public.profiles where avatar_id is not null) as picks,
  (select count(*) from public.profiles) as profiles_rows;
```
Send back "applied" and the numbers. Never paste a password or key.

## Undo (only if you decide to back out)
To hide the feature, turn the app flag off; the database can stay. To remove the column, save any picks first:
```sql
create table public.profiles_avatar_backup as
select id, avatar_id from public.profiles where avatar_id is not null;
alter table public.profiles_avatar_backup enable row level security;
revoke all on public.profiles_avatar_backup from anon, authenticated;
```
Then run `supabase/rollbacks/2027-01-02_profiles_avatar_id.sql`.
