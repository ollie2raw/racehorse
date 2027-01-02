#!/usr/bin/env bash
# Proves the repository's SQL applies to an EMPTY database, in a fixed order, and leaves no hard security-posture failure.
#
# 1. server/scripts/setupIdentityAuditDb.sh builds a disposable database from supabase/schema.sql, the top-level supabase/*.sql and every
#    supabase/migrations/*.sql, in byte order (it pins LC_ALL=C), on top of a minimal Supabase-shaped base (server/test/fixtures).
# 2. public.assert_security_posture(), the same function the weekly security-posture workflow runs against production, must report
#    hard_fail_count = 0: no public table without RLS, no client write grant on a table with RLS off.
#
# Why: three reviewed lockdown migrations once sat unapplied, and two migrations only apply in a lucky locale order or against a fixture that
# lags real Supabase (found 2026-12-18). Without a clean-apply run nothing notices until the owner applies them to production.
#
# Local only: refuses anything but a loopback PostgreSQL (the setup script enforces it).
# Usage: PGHOST=127.0.0.1 PGPORT=55439 PGUSER=postgres verifyMigrationsApplyClean.sh [dbname]
set -euo pipefail
DB="${1:-migrations_apply_clean}"
HERE="$(cd "$(dirname "$0")" && pwd)"
command -v psql >/dev/null || { echo "psql is required" >&2; exit 2; }

# The setup script applies the top-level supabase/*.sql files from a fixed list. A new file that is not on the list would be skipped
# silently and this job would claim more than it proves, so every top-level file must be accounted for (schema.sql is applied first).
missing=""
for f in "$HERE/../../supabase"/*.sql; do
  name="$(basename "$f" .sql)"
  [ "$name" = "schema" ] && continue
  grep -Eq "(^|[[:space:]])${name}([[:space:]]|;)" "$HERE/setupIdentityAuditDb.sh" || missing="$missing $name.sql"
done
if [ -n "$missing" ]; then
  echo "FAILED: top-level SQL not applied by setupIdentityAuditDb.sh (add it to its list):$missing" >&2
  exit 1
fi

bash "$HERE/setupIdentityAuditDb.sh" "$DB"

result="$(psql -X -q -At -d "$DB" -c "select (public.assert_security_posture()::jsonb)->>'hard_fail_count', (public.assert_security_posture()::jsonb)->>'advisory_count'")"
hard="${result%%|*}"; advisories="${result##*|}"
echo "security posture on the freshly migrated database: hard_fails=$hard advisories=$advisories"
if [ "$hard" != "0" ]; then
  echo "FAILED: the migrations leave $hard hard security-posture failure(s):" >&2
  psql -X -q -At -d "$DB" -c "select ' - ' || (x->>'check') || ' on ' || (x->>'object') || ': ' || left(x->>'detail', 160) from jsonb_array_elements((public.assert_security_posture()::jsonb)->'hard_fails') x" >&2
  exit 1
fi
# Behaviour a clean apply alone does not prove: guest results stay unranked before and after the guest makes an account. Then the rollback and a second
# apply must both work on the same database. The test uses synthetic users and rolls itself back.
guest="2027-01-01_daily_guest_origin.sql"
for f in "tests/daily_guest_origin.sql" "rollbacks/$guest" "migrations/$guest" "tests/daily_guest_origin.sql" "tests/daily_guest_origin_backfill.sql"; do
  psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$HERE/../../supabase/$f" >/dev/null || { echo "FAILED: supabase/$f" >&2; exit 1; }
done
echo "guest results stay unranked through account conversion; older results are marked as documented; rollback and re-apply work"

# Avatar column: own row only, id shape enforced, no guests. Then the rollback and a second apply on the same database.
avatar="2027-01-02_profiles_avatar_id.sql"
for f in "tests/profiles_avatar_id.sql" "tests/profiles_avatar_reserved.sql" "rollbacks/2027-01-02_profiles_avatar_reserved.sql" "tests/profiles_avatar_id.sql" "rollbacks/$avatar" "migrations/$avatar" "migrations/2027-01-02_profiles_avatar_reserved.sql" "tests/profiles_avatar_id.sql" "tests/profiles_avatar_reserved.sql"; do
  psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$HERE/../../supabase/$f" >/dev/null || { echo "FAILED: supabase/$f" >&2; exit 1; }
done
echo "avatar column: own-row writes, shape check, guest refusal and reserved ids hold; rollback and re-apply work"

# Client write access: with broad grants the check must fail, and the migrations must put it right.
# The retired tables predate the migrations here, so stand-ins are created. Keep this block last: other tables stay broadly granted after it.
access="$HERE/../../supabase/tests/profiles_write_access.sql"
for t in daily_puzzles daily_puzzle_scores daily_puzzle_submissions gauntlet_attempts gauntlet_day_solutions gauntlet_days gauntlet_ratings gauntlet_replays gauntlet_round_results gauntlet_seasons; do
  psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -c "do \$\$ begin if to_regclass('public.$t') is null then create table public.$t (id uuid); revoke all on public.$t from anon, authenticated; end if; end \$\$" >/dev/null 2>&1 || { echo "FAILED: stand-in $t" >&2; exit 1; }
done
psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$access" >/dev/null || { echo "FAILED: client write access" >&2; exit 1; }
psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -c "grant all on all tables in schema public to anon, authenticated" >/dev/null || exit 1
if psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$access" >/dev/null 2>&1; then echo "FAILED: the client write access check missed broad grants" >&2; exit 1; fi
psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$HERE/../../supabase/migrations/2027-01-02_profiles_write_access.sql" >/dev/null || exit 1
if psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$access" >/dev/null 2>&1; then echo "FAILED: the check missed writable retired tables" >&2; exit 1; fi
for f in "migrations/2027-01-02_retired_tables_read_only.sql" "tests/profiles_write_access.sql"; do
  psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$HERE/../../supabase/$f" >/dev/null || { echo "FAILED: supabase/$f" >&2; exit 1; }
done
echo "client write access: limited to username and character; retired tables are read-only"

count="$(ls "$HERE/../../supabase/migrations"/*.sql | wc -l | tr -d ' ')"
echo "OK: schema.sql, the top-level SQL and $count migrations applied cleanly and the posture has no hard failures."
