-- For a freshly migrated, disposable test database only (CI: server/scripts/verifyMigrationsApplyClean.sh). Never production.
-- Uses synthetic users and rolls itself back.
begin;

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-00000000a001', false),
  ('00000000-0000-4000-8000-00000000a002', false),
  ('00000000-0000-4000-8000-00000000a003', true);
insert into public.profiles (id, username) values
  ('00000000-0000-4000-8000-00000000a001', 'avatar_test_one'),
  ('00000000-0000-4000-8000-00000000a002', 'avatar_test_two'),
  ('00000000-0000-4000-8000-00000000a003', 'avatar_test_guest')
on conflict (id) do update set username = excluded.username;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a001","role":"authenticated","is_anonymous":false}', true);

do $$
declare
  me constant uuid := '00000000-0000-4000-8000-00000000a001';
  other constant uuid := '00000000-0000-4000-8000-00000000a002';
  bad text;
  changed int;
begin
  update public.profiles set avatar_id = 'split-flag-2' where id = me;
  get diagnostics changed = row_count;
  if changed <> 1 then raise exception 'a player could not set their own avatar'; end if;

  update public.profiles set avatar_id = 'split-flag-2' where id = other;
  get diagnostics changed = row_count;
  if changed <> 0 then raise exception 'a player changed another player''s avatar'; end if;

  foreach bad in array array['', 'Upper', 'under_score', '-lead', 'trail-', 'two--hyphens', '../x', 'a/b', repeat('a', 33)] loop
    begin
      update public.profiles set avatar_id = bad where id = me;
      raise exception 'avatar id % was accepted', quote_literal(bad);
    exception when check_violation then null;
    end;
  end loop;
  update public.profiles set avatar_id = repeat('a', 32) where id = me;
  update public.profiles set avatar_id = null where id = me;

  begin
    update public.profiles set glicko_rating = 3000 where id = me;
    raise exception 'the avatar grant widened what a player may write';
  exception when insufficient_privilege then null;
  end;
end
$$;

-- A guest (anonymous session) cannot pick one, and can still have none.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a003","role":"authenticated","is_anonymous":true}', true);
do $$
begin
  begin
    update public.profiles set avatar_id = 'split-flag-2' where id = '00000000-0000-4000-8000-00000000a003';
    raise exception 'a guest set an avatar';
  exception when insufficient_privilege then
    if sqlerrm <> 'avatar_guest_not_allowed' then raise; end if;
  end;
  update public.profiles set avatar_id = null where id = '00000000-0000-4000-8000-00000000a003';
end
$$;

-- The server's own marker also counts, for a token minted before it carried the anonymous claim.
reset role;
update public.profiles set is_guest = true where id = '00000000-0000-4000-8000-00000000a002';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a002","role":"authenticated"}', true);
do $$
begin
  begin
    update public.profiles set avatar_id = 'split-flag-2' where id = '00000000-0000-4000-8000-00000000a002';
    raise exception 'a player marked as a guest set an avatar';
  exception when insufficient_privilege then
    if sqlerrm <> 'avatar_guest_not_allowed' then raise; end if;
  end;
end
$$;

rollback;
