/**
 * Daily Fritz newcomer ramp migration (supabase/migrations/2026-12-22_daily_fritz_newcomer_ramp.sql), against the REAL schema in the
 * owned loopback PostgreSQL the identity-audit suite uses (setup commands: see reviewJobsUserCascade.postgres.integration.test.ts):
 *
 *   IDENTITY_AUDIT_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55449/racehorse_identity_audit npx vitest run src/dailyFritzNewcomerRamp.postgres.integration.test.ts
 *
 * Skipped unless that exact loopback URL is set. Never point this at a real project. The suite leaves the database migrated.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const DB_URL = process.env.IDENTITY_AUDIT_TEST_DATABASE_URL ?? 'postgresql://postgres@127.0.0.1:55439/racehorse_identity_audit';
const enabled = /^postgresql:\/\/postgres@127\.0\.0\.1:\d+\/racehorse_identity_audit$/.test(DB_URL)
  && process.env.IDENTITY_AUDIT_TEST_DATABASE_URL === DB_URL;
const d = enabled ? describe : describe.skip;

const SUPABASE = join(__dirname, '..', '..', 'supabase');
const MIGRATION = join(SUPABASE, 'migrations', '2026-12-22_daily_fritz_newcomer_ramp.sql');
const ROLLBACK = join(SUPABASE, 'rollbacks', '2026-12-22_daily_fritz_newcomer_ramp.sql');

function psql(input: string): string {
  if (!enabled) throw new Error('Refusing nonlocal database');
  return execFileSync(process.env.PSQL_BIN || 'psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-At', DB_URL], {
    input, encoding: 'utf8', timeout: 30_000, stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}
const applyFile = (path: string) => psql(readFileSync(path, 'utf8'));
const q = (v: string) => `'${v.replace(/'/g, "''")}'`;
const fails = (sql: string, message: RegExp) => {
  try { psql(sql); } catch (error) { expect(String((error as { stderr?: unknown }).stderr ?? error)).toMatch(message); return; }
  throw new Error(`expected failure ${message}`);
};
const digest = (n: number) => n.toString(16).padStart(64, '0');
const hasColumn = () => psql("select count(*) from information_schema.columns where table_schema='public' and table_name='daily_fritz_attempts' and column_name='newcomer_ramp'") === '1';

const user = randomUUID();
const otherUser = randomUUID();
const DAY = '2031-03-01';
const BASE = `daily-fritz:${DAY}:r2:s1`;
const VARIANT = `${BASE}:newcomer`;

function publish(id: string, runDate: string, tier: string, variant: boolean, n: number): string {
  const pkg = JSON.stringify({ challengeId: id, fritzTier: tier, ...(variant ? { variant: 'newcomer' } : {}) });
  return psql(`select challenge_id from public.publish_daily_fritz_challenge(${q(id)}, ${q(runDate)}, 1, 1, 1, 2, 1, 2, 5, 3, 'c', 2, 'America/Los_Angeles', ${q(digest(n))}, ${q(pkg)}::jsonb, now());`);
}
function seedRun(runDate: string) {
  psql(`insert into public.daily_fritz_runs(run_date, seed, fritz_tier, deal_size, winning_score, status, hand_deals) values (${q(runDate)}, 's', 'elite', 7, 60, 'live', '[]'::jsonb) on conflict do nothing;`);
}
function start(userId: string, challengeId: string, op: string): string {
  return psql(`select outcome || ':' || coalesce(response->>'attempt_id','') from public.start_daily_fritz_attempt_command(${q(userId)}, ${q(challengeId)}, ${q(op)}, ${q(digest(77))}, '{}'::jsonb);`);
}
const marker = (attemptId: string) => psql(`select newcomer_ramp from public.daily_fritz_attempts where id = ${q(attemptId)}`);
const handReceipt = (game: number, hand: number, n: number) => JSON.stringify({ gameNumber: game, handIndex: hand, transcriptDigest: digest(n), actionCount: 5, playerScoreAfter: 16, fritzScoreAfter: 63, winner: 'fritz', verificationVersion: 2 });
const gameReceipt = (game: number, n: number) => JSON.stringify({ gameNumber: game, playerScore: 16, fritzScore: 63, pointDiff: -47, playerWon: false, actionCount: 5, handsPlayed: 1, resultDigest: digest(n) });
function recordGame1(userId: string, attemptId: string, result: object, op: string): string {
  return psql(`select outcome || ':' || coalesce(error_code,'') from public.commit_daily_fritz_attempt_command(${q(userId)}, ${q(attemptId)}, ${q(op)}, 'record_verified_game', ${q(digest(5))}, 1, 'started', 1, 0, ${q(JSON.stringify(result))}::jsonb, null, null, null, null, null, null, null, ${q(handReceipt(1, 0, 11))}::jsonb, ${q(gameReceipt(1, 12))}::jsonb, 'game_recorded', '{}'::jsonb);`);
}
const oneGameSkunk = { version: 2, format: 'best_of_3', setWinner: 'fritz', instantSkunk: true, skunkGameNumber: 1, verification_status: 'verified', games: [{ gameNumber: 1, playerWon: false }] };
const oneGameContinuing = { version: 2, format: 'best_of_3', verification_status: 'verified', games: [{ gameNumber: 1, playerWon: false }] };

d('daily fritz newcomer ramp migration', () => {
  afterAll(() => { applyFile(MIGRATION); });
  let baseAttempt = '';
  let rampAttempt = '';

  it('adds the marker as a boolean, not null, default false, and old rows read false', () => {
    expect(psql("select data_type || ':' || is_nullable || ':' || column_default from information_schema.columns where table_schema='public' and table_name='daily_fritz_attempts' and column_name='newcomer_ramp'"))
      .toBe('boolean:NO:false');
  });

  it('allows a second published challenge for one date that differs only by variant, and still refuses true duplicates', () => {
    seedRun(DAY);
    for (const id of [user, otherUser]) psql(`insert into auth.users(id, email) values (${q(id)}, ${q(`${id}@racehorse-test.invalid`)}) on conflict do nothing;`);
    expect(publish(BASE, DAY, 'elite', false, 1)).toBe(BASE);
    expect(publish(VARIANT, DAY, 'standard', true, 2)).toBe(VARIANT);
    fails(`select * from public.publish_daily_fritz_challenge('${BASE}:dup', '${DAY}', 1, 1, 1, 2, 1, 2, 5, 3, 'c', 2, 'America/Los_Angeles', '${digest(3)}', '{"fritzTier":"elite"}'::jsonb, now());`, /unique|duplicate/i);
    fails(`select * from public.publish_daily_fritz_challenge('${VARIANT}:dup', '${DAY}', 1, 1, 1, 2, 1, 2, 5, 3, 'c', 2, 'America/Los_Angeles', '${digest(4)}', '{"fritzTier":"standard","variant":"newcomer"}'::jsonb, now());`, /unique|duplicate/i);
  });

  it('start marks an attempt on the variant challenge and leaves a normal attempt unmarked', () => {
    const veteran = start(otherUser, BASE, 'start-operation-base');
    baseAttempt = veteran.split(':').pop()!;
    expect(veteran).toMatch(/^committed:/);
    expect(marker(baseAttempt)).toBe('f');
    const newcomer = start(user, VARIANT, 'start-operation-variant');
    rampAttempt = newcomer.split(':').pop()!;
    expect(marker(rampAttempt)).toBe('t');
    // a replay changes nothing
    expect(start(user, VARIANT, 'start-operation-variant')).toMatch(/^committed:/);
    expect(marker(rampAttempt)).toBe('t');
  });

  it('record game: an unmarked attempt may end the set after game 1 on an instant skunk (as today)', () => {
    expect(recordGame1(otherUser, baseAttempt, oneGameSkunk, 'game:1:record')).toBe('committed:');
  });

  it('record game: a marked attempt may not end after game 1, and one that continues is accepted', () => {
    fails(`select * from public.commit_daily_fritz_attempt_command(${q(user)}, ${q(rampAttempt)}, 'game:1:record', 'record_verified_game', ${q(digest(5))}, 1, 'started', 1, 0, ${q(JSON.stringify(oneGameSkunk))}::jsonb, null, null, null, null, null, null, null, ${q(handReceipt(1, 0, 11))}::jsonb, ${q(gameReceipt(1, 12))}::jsonb, 'game_recorded', '{}'::jsonb);`, /daily_fritz_newcomer_instant_end_forbidden/);
    // nothing was written by the refused command
    expect(psql(`select count(*) from public.daily_fritz_verified_games where attempt_id = ${q(rampAttempt)}`)).toBe('0');
    const continuing = psql(`select outcome from public.commit_daily_fritz_attempt_command(${q(user)}, ${q(rampAttempt)}, 'game:1:record', 'record_verified_game', ${q(digest(5))}, 1, 'started', 2, 0, ${q(JSON.stringify(oneGameContinuing))}::jsonb, null, null, null, null, null, null, null, ${q(handReceipt(1, 0, 11))}::jsonb, ${q(gameReceipt(1, 12))}::jsonb, 'game_recorded', '{}'::jsonb);`);
    expect(continuing).toBe('committed');
  });

  it('finalize: a marked attempt with a one-game set is refused; the same shape on an unmarked attempt is accepted as today', () => {
    const rampTwo = start(otherUser, VARIANT, 'start-operation-variant-2'); // other user is already on the base challenge for the day
    expect(rampTwo).toMatch(/^rejected:|^committed:/);
    const mk = (uid: string, challenge: string, ramp: boolean) => {
      const id = randomUUID();
      psql(`insert into public.daily_fritz_attempts(id, run_date, user_id, status, current_game_number, current_hand_index, revision, challenge_id, newcomer_ramp)
            values (${q(id)}, ${q(DAY)}, ${q(uid)}, 'started', 1, 0, 1, ${q(challenge)}, ${ramp}) on conflict do nothing;`);
      return id;
    };
    const third = randomUUID();
    psql(`insert into auth.users(id, email) values (${q(third)}, ${q(`${third}@racehorse-test.invalid`)});`);
    const fourth = randomUUID();
    psql(`insert into auth.users(id, email) values (${q(fourth)}, ${q(`${fourth}@racehorse-test.invalid`)});`);
    const marked = mk(third, VARIANT, true);
    const unmarked = mk(fourth, BASE, false);
    const result = { version: 2, format: 'best_of_3', setWinner: 'fritz', verification_status: 'legacy_unverified', games: [{ gameNumber: 1, playerWon: false }] };
    const finalize = (uid: string, attemptId: string) => `select outcome from public.commit_daily_fritz_attempt_command(${q(uid)}, ${q(attemptId)}, 'finalize-op-1', 'finalize_verified_attempt', ${q(digest(6))}, 1, 'completed', 1, 0, ${q(JSON.stringify(result))}::jsonb, 0, 2, -2, false, 10, 3, null, null, null, 'attempt_completed', '{}'::jsonb);`;
    fails(finalize(third, marked), /daily_fritz_newcomer_instant_end_forbidden/);
    expect(psql(finalize(fourth, unmarked))).toBe('committed');
  });

  it('rollback removes the marker, restores one challenge per date, deletes no row; re-applying restores everything', () => {
    applyFile(ROLLBACK);
    expect(hasColumn()).toBe(false);
    // the old guard is back: a second base-shaped challenge on a date is refused, existing rows (including the variant) are untouched
    expect(psql(`select count(*) from public.daily_fritz_published_challenges where run_date = ${q(DAY)}`)).toBe('2');
    // the old one-per-date rule is back for rows without a variant
    seedRun('2031-03-02');
    expect(publish('daily-fritz:2031-03-02:r2:s1', '2031-03-02', 'elite', false, 21)).toBe('daily-fritz:2031-03-02:r2:s1');
    fails(`select * from public.publish_daily_fritz_challenge('daily-fritz:2031-03-02:r2:s1:dup', '2031-03-02', 1, 1, 1, 2, 1, 2, 5, 3, 'c', 2, 'America/Los_Angeles', '${digest(22)}', '{"fritzTier":"elite"}'::jsonb, now());`, /unique|duplicate/i);
    // the old finalize function has no newcomer exception
    expect(psql("select count(*) from pg_proc where proname='commit_daily_fritz_attempt_command' and prosrc like '%newcomer%'")).toBe('0');
    applyFile(MIGRATION);
    expect(hasColumn()).toBe(true);
    expect(publish('daily-fritz:2031-03-02:r2:s1:newcomer', '2031-03-02', 'standard', true, 23)).toBe('daily-fritz:2031-03-02:r2:s1:newcomer');
  });

  it('is safe to apply twice, and the functions stay service-role only', () => {
    applyFile(MIGRATION);
    applyFile(MIGRATION);
    expect(psql("select has_function_privilege('anon', 'public.commit_daily_fritz_attempt_command(uuid,uuid,text,text,text,bigint,text,int,int,jsonb,int,int,int,boolean,int,int,text,jsonb,jsonb,text,jsonb)', 'execute')")).toBe('f');
    expect(psql("select has_function_privilege('authenticated', 'public.start_daily_fritz_attempt_command(uuid,text,text,text,jsonb)', 'execute')")).toBe('f');
    expect(psql("select has_function_privilege('anon', 'public.invalidate_daily_fritz_challenge(date,text)', 'execute')")).toBe('f');
  });
});
