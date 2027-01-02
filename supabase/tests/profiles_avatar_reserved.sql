-- For a freshly migrated, disposable test database only (CI: server/scripts/verifyMigrationsApplyClean.sh). Never production.
-- Ids kept for the bot are never a player's character, whoever writes them. Uses a synthetic user and rolls itself back.
begin;

insert into auth.users (id, is_anonymous) values ('00000000-0000-4000-8000-00000000b001', false);
insert into public.profiles (id, username) values ('00000000-0000-4000-8000-00000000b001', 'reserved_test')
on conflict (id) do update set username = excluded.username;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000b001","role":"authenticated","is_anonymous":false}', true);
do $$
declare
  me constant uuid := '00000000-0000-4000-8000-00000000b001';
  ok text;
  reserved text;
begin
  foreach ok in array array['owl', 'domino-king', 'robot', 'bot', 'fritzy'] loop
    update public.profiles set avatar_id = ok where id = me;
    if (select avatar_id from public.profiles where id = me) is distinct from ok then raise exception 'a normal pick did not save: %', ok; end if;
  end loop;
  foreach reserved in array array['fritz', 'fritz-gold', 'bot-one'] loop
    begin
      update public.profiles set avatar_id = reserved where id = me;
      raise exception 'a player saved the reserved id %', reserved;
    exception when insufficient_privilege then
      if sqlerrm <> 'avatar_reserved' then raise; end if;
    end;
  end loop;
end
$$;

-- The server's own role is refused too, and a row that somehow already holds one can still be edited and cleared.
reset role;
do $$
declare
  me constant uuid := '00000000-0000-4000-8000-00000000b001';
begin
  begin
    update public.profiles set avatar_id = 'fritz' where id = me;
    raise exception 'the server role saved a reserved id';
  exception when insufficient_privilege then
    if sqlerrm <> 'avatar_reserved' then raise; end if;
  end;
end
$$;
alter table public.profiles disable trigger profiles_avatar_guard;
update public.profiles set avatar_id = 'fritz' where id = '00000000-0000-4000-8000-00000000b001';
alter table public.profiles enable trigger profiles_avatar_guard;
set local role authenticated;
update public.profiles set username = 'reserved_test_two' where id = '00000000-0000-4000-8000-00000000b001';
update public.profiles set avatar_id = null where id = '00000000-0000-4000-8000-00000000b001';

rollback;
