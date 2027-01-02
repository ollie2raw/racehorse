-- Character avatars: profiles.avatar_id (Tier C; see docs/ops/avatar-column-owner-steps.md).
--
-- What it does. Adds ONE nullable column, public.profiles.avatar_id text, null (initials) for every existing row. A signed-in player
-- may write it on their own row (the existing profiles_update_own policy restricts the row); a guest (anonymous session) may not set it.
-- The database checks only the SHAPE of an id, not a list, so adding art never needs a migration: the app draws initials for any id
-- it does not know. Nothing reads or writes the column until a client built with VITE_ENABLE_AVATARS=true ships.
--
-- Safe to re-run. One short transaction with a 3 second lock timeout: if something holds a lock on profiles it gives up and changes
-- nothing, so run it again a little later. Adding a nullable column without a default does not rewrite the table.
-- Rollback: supabase/rollbacks/2027-01-02_profiles_avatar_id.sql.

begin;
set local lock_timeout = '3s';

alter table public.profiles
  add column if not exists avatar_id text;

alter table public.profiles
  drop constraint if exists profiles_avatar_id_shape;
alter table public.profiles
  add constraint profiles_avatar_id_shape
  check (avatar_id is null or (char_length(avatar_id) <= 32 and avatar_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'));

-- Guests keep their initials. Two signs, either one refuses: the session's own `is_anonymous` claim, and the server-written
-- profiles.is_guest marker. The marker is read through to_jsonb so this works whether or not that column exists.
create or replace function public.profiles_avatar_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.avatar_id is not null
     and (tg_op = 'INSERT' or new.avatar_id is distinct from old.avatar_id)
     and (
       coalesce(nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::pg_catalog.jsonb ->> 'is_anonymous', 'false') = 'true'
       or coalesce(pg_catalog.to_jsonb(new) ->> 'is_guest', 'false') = 'true'
     )
  then
    raise exception 'avatar_guest_not_allowed' using errcode = '42501';
  end if;
  return new;
end
$$;

drop trigger if exists profiles_avatar_guard on public.profiles;
create trigger profiles_avatar_guard
  before insert or update of avatar_id on public.profiles
  for each row execute function public.profiles_avatar_guard();

grant update (avatar_id) on table public.profiles to authenticated;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'avatar_id' and data_type = 'text'
  ) or not pg_catalog.has_column_privilege('authenticated', 'public.profiles', 'avatar_id', 'update') then
    raise exception 'profiles.avatar_id was not created with its grant';
  end if;
end
$$;

commit;
