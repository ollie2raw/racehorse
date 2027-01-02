-- NOT APPLIED yet (Tier C, owner runs it). Retired puzzle and gauntlet tables: no client writes them any more, so clients only read.
-- The server's own role is unchanged, and so are reads, row policies and data. Safe to re-run; tables that do not exist are skipped.
begin;
set local lock_timeout = '3s';
do $$
declare
  t text;
begin
  foreach t in array array['daily_puzzles', 'daily_puzzle_scores', 'daily_puzzle_submissions', 'gauntlet_attempts', 'gauntlet_day_solutions',
    'gauntlet_days', 'gauntlet_ratings', 'gauntlet_replays', 'gauntlet_round_results', 'gauntlet_seasons'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('revoke insert, update, delete, truncate, references, trigger on table public.%I from public, anon, authenticated', t);
    if has_any_column_privilege('authenticated', 'public.' || t, 'insert, update') or has_table_privilege('authenticated', 'public.' || t, 'delete')
       or has_any_column_privilege('anon', 'public.' || t, 'insert, update') or has_table_privilege('anon', 'public.' || t, 'delete') then
      raise exception 'clients can still write %', t;
    end if;
  end loop;
end
$$;
commit;
