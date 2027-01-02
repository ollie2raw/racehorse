-- Reserved character ids (Tier C). 'fritz', 'fritz-...' and 'bot-...' belong to the bot and are never a player's character.
-- Replaces the guard function from 2027-01-02_profiles_avatar_id.sql with the same rules plus this one, for every role, on a change of
-- avatar_id only: nothing is rewritten, and a row that already held one can still be edited (the app draws initials for it).
-- Re-running 2027-01-02_profiles_avatar_id.sql puts the old function back: run this file again after it.
-- Safe to re-run. Rollback: supabase/rollbacks/2027-01-02_profiles_avatar_reserved.sql.

begin;
set local lock_timeout = '3s';

create or replace function public.profiles_avatar_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.avatar_id is not null and (tg_op = 'INSERT' or new.avatar_id is distinct from old.avatar_id) then
    if new.avatar_id ~ '^(fritz$|fritz-|bot-)' then
      raise exception 'avatar_reserved' using errcode = '42501';
    end if;
    if coalesce(nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::pg_catalog.jsonb ->> 'is_anonymous', 'false') = 'true'
       or coalesce(pg_catalog.to_jsonb(new) ->> 'is_guest', 'false') = 'true' then
      raise exception 'avatar_guest_not_allowed' using errcode = '42501';
    end if;
  end if;
  return new;
end
$$;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_trigger
    where tgrelid = 'public.profiles'::pg_catalog.regclass and tgname = 'profiles_avatar_guard' and tgenabled = 'O'
  ) then
    raise exception 'the avatar guard is not on profiles';
  end if;
end
$$;

commit;
