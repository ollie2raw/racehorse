-- Rollback for 2027-01-02_profiles_avatar_reserved.sql: puts back the guard function from 2027-01-02_profiles_avatar_id.sql.
begin;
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
commit;
