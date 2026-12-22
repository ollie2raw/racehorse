/**
 * anonymise_deleted_user(uuid) (migration 2026-12-22_anonymise_deleted_user.sql): after an account is deleted, its id and username
 * are scrubbed out of old match logs, results and the opponent's side stay intact, a second run changes nothing, other users are
 * untouched, only the service role may call it, and the rollback drops it. Runs against the REAL schema in the owned loopback
 * PostgreSQL the identity-audit suite uses (see reviewJobsUserCascade.postgres.integration.test.ts for the setup commands):
 *
 *   IDENTITY_AUDIT_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55439/racehorse_identity_audit npx vitest run src/anonymiseDeletedUser.postgres.integration.test.ts
 *
 * Skipped unless that exact loopback URL is set. Never point this at a real project. The suite leaves the database migrated.
 */
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';

const DB_URL = process.env.IDENTITY_AUDIT_TEST_DATABASE_URL ?? 'postgresql://postgres@127.0.0.1:55439/racehorse_identity_audit';
const enabled = /^postgresql:\/\/postgres@127\.0\.0\.1:\d+\/racehorse_identity_audit$/.test(DB_URL)
  && process.env.IDENTITY_AUDIT_TEST_DATABASE_URL === DB_URL;
const d = enabled ? describe : describe.skip;

const SUPABASE = join(__dirname, '..', '..', 'supabase');
const MIGRATION = join(SUPABASE, 'migrations', '2026-12-22_anonymise_deleted_user.sql');
const ROLLBACK = join(SUPABASE, 'rollbacks', '2026-12-22_anonymise_deleted_user.sql');
const PLACEHOLDER_RE = /^de1e7ed0-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function psql(input: string): string {
  if (!enabled) throw new Error('Refusing nonlocal database');
  return execFileSync(process.env.PSQL_BIN || 'psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-At', DB_URL], {
    input, encoding: 'utf8', timeout: 30_000, stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}
const applyFile = (path: string) => psql(readFileSync(path, 'utf8'));
const q = (v: string) => `'${v.replace(/'/g, "''")}'`;
const lit = (v: unknown) => `${q(JSON.stringify(v))}::jsonb`;
const fnExists = () => psql("select count(*) from pg_proc where proname = 'anonymise_deleted_user'") === '1';
const trgExists = () => psql("select count(*) from pg_trigger where tgname = 'room_match_logs_scrub_deleted_users' and not tgisinternal") === '1';
const addUser = (id: string) => psql(`insert into auth.users(id, email, raw_user_meta_data) values (${q(id)}, ${q(`${id}@racehorse-test.invalid`)}, ${q(JSON.stringify({ username: `u${id.slice(0, 12)}` }))}::jsonb);`);
const deleteUser = (id: string) => psql(`delete from auth.users where id = ${q(id)};`);

type Seat = { id: string; userId: string | null; username: string };

function insertLog(opts: { matchId: string; seats: Seat[]; status?: string }): void {
  const { matchId, seats } = opts;
  const events = [
    ...seats.map((s, i) => ({ id: randomUUID(), sequence: i + 1, type: 'player_joined', matchId, actorSocketId: `sock-${i}`, actorUserId: s.userId,
      payload: { username: s.username, via: 'room:join' } })),
    { id: randomUUID(), sequence: seats.length + 1, type: 'tile_played', matchId, actorSocketId: 'sock-0', actorUserId: seats[0]!.userId, payload: { tile: [6, 6] } },
  ];
  const summary = { status: opts.status ?? 'completed', winnerId: seats[0]!.id, scores: Object.fromEntries(seats.map((s, i) => [s.id, 100 - i * 30])), note: `seat owner ${seats[0]!.userId ?? 'guest'}` };
  const snapshot = { playerIds: seats.map((s) => s.id), players: Object.fromEntries(seats.map((s) => [s.id, { score: 1 }])), winnerId: seats[0]!.id };
  psql(`insert into public.room_match_logs(match_id, room_code, status, event_log_version, last_event_sequence, event_count, participant_user_ids, participants, summary, state_snapshot, events)
    values (${q(matchId)}, ${q(`R${matchId.slice(0, 5).toUpperCase()}`)}, ${q(opts.status ?? 'completed')}, 1, ${events.length}, ${events.length},
      ${q(`{${seats.map((s) => s.userId).filter(Boolean).join(',')}}`)}::uuid[],
      ${lit(seats.map((s, i) => ({ id: s.id, username: s.username, userId: s.userId, seatIndex: i })))},
      ${lit(summary)}, ${lit(snapshot)}, ${lit(events)});`);
}
const rowJson = (matchId: string) => JSON.parse(psql(`select to_jsonb(l) from public.room_match_logs l where match_id = ${q(matchId)}`)) as Record<string, any>;
const rowText = (matchId: string) => psql(`select to_jsonb(l)::text from public.room_match_logs l where match_id = ${q(matchId)}`);
const anonymise = (userId: string) => JSON.parse(psql(`select public.anonymise_deleted_user(${q(userId)})`)) as Record<string, number>;

d('anonymise_deleted_user', () => {
  afterAll(() => { applyFile(MIGRATION); });

  const u1 = randomUUID(); // the deleted player
  const u2 = randomUUID(); // the opponent
  const u3 = randomUUID(); // a bystander in an unrelated game
  const nameU1 = `gone_${u1.slice(0, 8)}`;
  const nameU2 = `stays_${u2.slice(0, 8)}`;
  const nameU3 = `other_${u3.slice(0, 8)}`;
  const logA = randomUUID(); // u1 vs u2
  const logB = randomUUID(); // u2 vs u3 (u1 not in it)
  const logC = randomUUID(); // u1 vs a guest
  const seatU1 = `seat-${u1.slice(0, 6)}`;

  it('seeds three logs and two authority events; the deleted player is in them', () => {
    for (const id of [u1, u2, u3]) addUser(id); // the trigger leaves rows alone while every participant still has an account
    insertLog({ matchId: logA, seats: [{ id: seatU1, userId: u1, username: nameU1 }, { id: 'seat-b', userId: u2, username: nameU2 }] });
    insertLog({ matchId: logB, seats: [{ id: 'seat-c', userId: u2, username: nameU2 }, { id: 'seat-d', userId: u3, username: nameU3 }] });
    insertLog({ matchId: logC, seats: [{ id: 'seat-e', userId: u1, username: nameU1 }, { id: 'seat-g', userId: null, username: 'Guest 7' }], status: 'abandoned' });
    for (const uid of [u1, u2]) {
      psql(`insert into public.mp_authority_events(event, room_code, payload) values ('private_move_log_verification_failed', 'RX1', ${lit({ userId: uid, reason: 'x' })});`);
    }
    expect(rowText(logA)).toContain(u1);
    expect(rowText(logA)).toContain(nameU1);
    expect(rowText(logC)).toContain(nameU1);
    expect(rowText(logB)).toContain(u3);
  });

  it('only the service role can execute it', () => {
    expect(psql("select has_function_privilege('service_role', 'public.anonymise_deleted_user(uuid)', 'EXECUTE')")).toBe('t');
    for (const role of ['anon', 'authenticated']) {
      expect(psql(`select has_function_privilege('${role}', 'public.anonymise_deleted_user(uuid)', 'EXECUTE')`)).toBe('f');
      expect(() => psql(`set role ${role}; select public.anonymise_deleted_user(${q(u1)});`)).toThrow(/permission denied/);
    }
    // nothing changed by the refused calls
    expect(rowText(logA)).toContain(u1);
  });

  it('the placeholder shape is a valid version-4 uuid with the reserved prefix (the log reader accepts it as a signed-in player)', () => {
    expect('de1e7ed0-1234-4abc-8def-0123456789ab').toMatch(UUID_V4);
    expect('de1e7ed0-1234-4abc-8def-0123456789ab').toMatch(PLACEHOLDER_RE);
  });

  it('scrubs the deleted player\'s id and username from every column, keeping results, the opponent and the log\'s integrity fields', () => {
    const beforeA = rowJson(logA);
    const beforeB = rowText(logB);
    const result = anonymise(u1);
    expect(result).toEqual({ room_match_logs: 2, mp_authority_events: 1 });

    const afterA = rowJson(logA);
    const textA = rowText(logA);
    expect(textA).not.toContain(u1);
    expect(textA).not.toContain(nameU1);
    const phA: string = afterA.participant_user_ids[0];
    expect(phA).toMatch(PLACEHOLDER_RE);
    expect(phA).toMatch(UUID_V4);
    expect(afterA.participant_user_ids).toEqual([phA, u2]);
    expect(afterA.participants[0]).toEqual({ id: seatU1, username: 'Deleted player', userId: phA, seatIndex: 0 });
    // the opponent is untouched
    expect(afterA.participants[1]).toEqual(beforeA.participants[1]);
    expect(afterA.events.filter((e: any) => e.actorUserId === u2)).toEqual(beforeA.events.filter((e: any) => e.actorUserId === u2));
    expect(afterA.events[0].actorUserId).toBe(phA);
    expect(afterA.events[0].payload).toEqual({ username: 'Deleted player', via: 'room:join' });
    // game facts and integrity fields are exactly as they were
    for (const key of ['match_id', 'room_code', 'status', 'event_log_version', 'last_event_sequence', 'event_count', 'started_at', 'archived_at']) {
      expect(afterA[key]).toEqual(beforeA[key]);
    }
    expect(afterA.events).toHaveLength(beforeA.events.length);
    expect(afterA.events.map((e: any) => [e.id, e.sequence, e.type, e.matchId])).toEqual(beforeA.events.map((e: any) => [e.id, e.sequence, e.type, e.matchId]));
    expect(afterA.events[2].payload).toEqual({ tile: [6, 6] });
    expect(afterA.state_snapshot).toEqual(beforeA.state_snapshot);
    expect(afterA.summary.scores).toEqual(beforeA.summary.scores);
    expect(afterA.summary.winnerId).toBe(beforeA.summary.winnerId);
    expect(afterA.summary.note).toBe(`seat owner ${phA}`); // an id inside free JSON is scrubbed too

    // a game with a guest: the deleted player is scrubbed, the guest is not
    const afterC = rowJson(logC);
    expect(rowText(logC)).not.toContain(u1);
    expect(afterC.participants[1]).toMatchObject({ username: 'Guest 7', userId: null });
    expect(afterC.status).toBe('abandoned');

    // a game the player was not in, and another player's authority event, are byte-for-byte unchanged
    expect(rowText(logB)).toBe(beforeB);
    const authority = psql("select payload ->> 'userId' from public.mp_authority_events where room_code = 'RX1' order by payload ->> 'userId'").split('\n');
    expect(authority).toContain(u2);
    expect(authority.filter((x) => PLACEHOLDER_RE.test(x))).toHaveLength(1);
    expect(authority).not.toContain(u1);
  });

  it('the placeholder is random per log: the same deleted player gets unrelated ids in two games, and none is derived from the real id', () => {
    const idA = rowJson(logA).participant_user_ids[0];
    const idC = rowJson(logC).participant_user_ids[0];
    expect(idA).toMatch(PLACEHOLDER_RE);
    expect(idC).toMatch(PLACEHOLDER_RE);
    expect(idA).not.toBe(idC);
    expect(idA.slice(8)).not.toBe(u1.slice(8));
  });

  it('two players of one match who both delete their accounts keep two different ids', () => {
    const a = randomUUID(); const b = randomUUID(); const m = randomUUID();
    for (const id of [a, b]) addUser(id);
    insertLog({ matchId: m, seats: [{ id: 'seat-x', userId: a, username: `x_${a.slice(0, 6)}` }, { id: 'seat-y', userId: b, username: `y_${b.slice(0, 6)}` }] });
    anonymise(a); anonymise(b);
    const row = rowJson(m);
    const [ia, ib] = row.participant_user_ids;
    expect(ia).toMatch(PLACEHOLDER_RE); expect(ib).toMatch(PLACEHOLDER_RE);
    expect(ia).not.toBe(ib);
    expect(row.participants.map((p: any) => p.userId)).toEqual([ia, ib]);
    expect(row.events.filter((e: any) => e.type === 'player_joined').map((e: any) => e.actorUserId)).toEqual([ia, ib]);
    expect(rowText(m)).not.toContain(a);
    expect(rowText(m)).not.toContain(b);
    expect(anonymise(a)).toEqual({ room_match_logs: 0, mp_authority_events: 0 });
    psql(`delete from public.room_match_logs where match_id = ${q(m)}; delete from auth.users where id in (${q(a)}, ${q(b)});`);
  });

  it('a live room\'s LATER save cannot write the original ids back once the account is gone', () => {
    deleteUser(u1); // the account is now deleted (the server deletes the auth user right after anonymising)
    const before = rowJson(logA);
    const original = rowJson(logA);
    const phA: string = before.participant_user_ids[0];
    // what a still-live room does: rewrite the whole row from its in-memory roster, with the ORIGINAL ids
    const stale = { ...original,
      participant_user_ids: [u1, u2],
      participants: original.participants.map((p: any, i: number) => i === 0 ? { ...p, userId: u1, username: nameU1 } : p),
      events: original.events.map((e: any) => e.actorUserId === phA ? { ...e, actorUserId: u1, payload: e.payload?.username ? { ...e.payload, username: nameU1 } : e.payload } : e),
      summary: { ...original.summary, note: `seat owner ${u1}` } };
    psql(`update public.room_match_logs set participant_user_ids = ${q(`{${u1},${u2}}`)}::uuid[], participants = ${lit(stale.participants)}, events = ${lit(stale.events)}, summary = ${lit(stale.summary)}, state_snapshot = ${lit(original.state_snapshot)}, status = 'completed' where match_id = ${q(logA)}`);
    const after = rowJson(logA);
    expect(rowText(logA)).not.toContain(u1);
    expect(rowText(logA)).not.toContain(nameU1);
    expect(after.participant_user_ids[1]).toBe(u2);
    expect(after.participant_user_ids[0]).toMatch(PLACEHOLDER_RE);
    expect(after.participants[0].userId).toBe(after.participant_user_ids[0]);
    expect(after.participants[0].username).toBe('Deleted player');
    expect(after.participants[1]).toEqual(original.participants[1]);
    expect(after.summary.scores).toEqual(original.summary.scores);
    expect(after.state_snapshot).toEqual(original.state_snapshot);
    expect(after.events.map((e: any) => [e.id, e.sequence, e.type])).toEqual(original.events.map((e: any) => [e.id, e.sequence, e.type]));
    // an insert of a brand-new row carrying the deleted id is scrubbed too; a signed-in participant (no profile needed) is not
    const m = randomUUID();
    insertLog({ matchId: m, seats: [{ id: 's1', userId: u1, username: nameU1 }, { id: 's2', userId: u2, username: nameU2 }] });
    expect(rowText(m)).not.toContain(u1);
    expect(rowJson(m).participant_user_ids[1]).toBe(u2);
    psql(`delete from public.room_match_logs where match_id = ${q(m)};`);
  });

  it('with the trigger disabled (the documented pause) the guard is off, and enabling it restores it', () => {
    const m = randomUUID();
    try {
      psql('alter table public.room_match_logs disable trigger room_match_logs_scrub_deleted_users;');
      insertLog({ matchId: m, seats: [{ id: 's1', userId: u1, username: nameU1 }, { id: 's2', userId: u2, username: nameU2 }] });
      expect(rowText(m)).toContain(u1);
    } finally {
      psql('alter table public.room_match_logs enable trigger room_match_logs_scrub_deleted_users;');
      psql(`delete from public.room_match_logs where match_id = ${q(m)};`);
    }
    expect(trgExists()).toBe(true);
  });

  it('is idempotent: a second run changes nothing and reports zero', () => {
    const before = [rowText(logA), rowText(logB), rowText(logC)];
    expect(anonymise(u1)).toEqual({ room_match_logs: 0, mp_authority_events: 0 });
    expect([rowText(logA), rowText(logB), rowText(logC)]).toEqual(before);
  });

  it('sets its own 3 second lock_timeout and fails fast (changing nothing) behind a long row lock', async () => {
    expect(psql("select array_to_string(proconfig, ',') from pg_proc where proname = 'anonymise_deleted_user'")).toContain('lock_timeout=3s');
    const a = randomUUID(); const b = randomUUID(); const m = randomUUID();
    addUser(a); addUser(b);
    insertLog({ matchId: m, seats: [{ id: 's0', userId: a, username: 'lk_a' }, { id: 's1', userId: b, username: 'lk_b' }] });
    deleteUser(a);
    const holder = promisify(execFile)(process.env.PSQL_BIN || 'psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-At', DB_URL, '-c',
      `begin; select 1 from public.room_match_logs where match_id = ${q(m)} for update; select pg_sleep(9); commit;`]);
    await new Promise((r) => setTimeout(r, 1500));
    const t0 = Date.now();
    let message = '';
    try { anonymise(a); } catch (e) { message = String((e as { stderr?: unknown }).stderr ?? e); }
    const took = Date.now() - t0;
    expect(message).toMatch(/lock timeout/i);
    expect(took).toBeLessThan(6000);
    await holder;
    expect(rowText(m)).toContain(a); // nothing changed
    expect(anonymise(a)).toEqual({ room_match_logs: 1, mp_authority_events: 0 }); // callable again once the lock is gone
    psql(`delete from public.room_match_logs where match_id = ${q(m)}; delete from auth.users where id = ${q(b)};`);
  }, 30_000);

  it('matches the id case-insensitively in participants and actor ids', () => {
    const a = randomUUID(); const m = randomUUID();
    addUser(a);
    insertLog({ matchId: m, seats: [{ id: 's0', userId: a.toUpperCase(), username: 'up_a' }, { id: 's1', userId: null, username: 'guest' }] });
    deleteUser(a);
    expect(anonymise(a)).toEqual({ room_match_logs: 1, mp_authority_events: 0 });
    const row = rowJson(m);
    expect(row.participants[0].username).toBe('Deleted player');
    expect(JSON.stringify(row.events)).not.toMatch(new RegExp(a, 'i'));
    psql(`delete from public.room_match_logs where match_id = ${q(m)};`);
  });

  it('ignores null and the placeholder itself', () => {
    expect(JSON.parse(psql('select public.anonymise_deleted_user(null)'))).toEqual({ room_match_logs: 0, mp_authority_events: 0 });
    expect(anonymise('de1e7ed0-1234-4abc-8def-0123456789ab')).toEqual({ room_match_logs: 0, mp_authority_events: 0 });
  });

  it('the migration is safe to run twice', () => {
    applyFile(MIGRATION);
    applyFile(MIGRATION);
    expect(fnExists()).toBe(true);
    expect(trgExists()).toBe(true);
    expect(psql(`select has_function_privilege('authenticated', 'public.anonymise_deleted_user(uuid)', 'EXECUTE')`)).toBe('f');
    expect(psql(`select has_function_privilege('authenticated', 'public.room_match_log_scrub_users(public.room_match_logs, uuid[])', 'EXECUTE')`)).toBe('f');
  });

  it('the rollback drops the function (and is idempotent), keeping already-anonymised rows; re-applying restores it', () => {
    try {
      applyFile(ROLLBACK);
      applyFile(ROLLBACK);
      expect(fnExists()).toBe(false);
      expect(trgExists()).toBe(false);
      expect(psql("select count(*) from pg_proc where proname in ('room_match_log_scrub_users','room_match_logs_scrub_deleted_users')")).toBe('0');
      expect(() => psql(`select public.anonymise_deleted_user(${q(u2)})`)).toThrow(/does not exist/);
      expect(rowText(logA)).not.toContain(u1);
      expect(rowText(logB)).toContain(u2);
    } finally {
      applyFile(MIGRATION);
    }
    expect(fnExists()).toBe(true);
    expect(trgExists()).toBe(true);
  });

  it('FAIL SAFE: if the scrub raises inside the trigger, the save still succeeds and the row is stored unscrubbed', () => {
    const dead = randomUUID(); const live = randomUUID(); const m = randomUUID();
    addUser(live);
    const events = [{ id: randomUUID(), sequence: 1, type: 'player_joined', matchId: m, actorSocketId: 's', actorUserId: dead, payload: { username: 'fs_name' } }];
    // Inside one transaction that is rolled back: replace the helper with one that raises, then save a log with a deleted participant.
    const out = psql(`begin;
      create or replace function public.room_match_log_scrub_users(r public.room_match_logs, p_ids uuid[]) returns public.room_match_logs
        language plpgsql as $f$ begin raise exception 'forced scrub failure'; end $f$;
      insert into public.room_match_logs(match_id, room_code, status, event_log_version, last_event_sequence, event_count, participant_user_ids, participants, events)
        values (${q(m)}, 'RFS01', 'completed', 1, 1, 1, ${q(`{${dead},${live}}`)}::uuid[],
          ${lit([{ id: 's0', username: 'fs_name', userId: dead, seatIndex: 0 }])}, ${lit(events)});
      select (select count(*) from public.room_match_logs where match_id = ${q(m)}) || '|' || (select participant_user_ids::text from public.room_match_logs where match_id = ${q(m)});
      rollback;`);
    expect(out).toBe(`1|{${dead},${live}}`); // saved, ids as given (the owner backfill cleans up later)
    expect(psql(`select count(*) from public.room_match_logs where match_id = ${q(m)}`)).toBe('0'); // the transaction was rolled back
    // and the trigger still works afterwards (helper restored by the rollback)
    insertLog({ matchId: m, seats: [{ id: 's0', userId: dead, username: 'fs_name' }, { id: 's1', userId: live, username: 'fs_live' }] });
    expect(rowText(m)).not.toContain(dead);
    psql(`delete from public.room_match_logs where match_id = ${q(m)}; delete from auth.users where id = ${q(live)};`);
  });

  describe('owner step 4 (batched backfill), extracted from the owner-steps doc and executed', () => {
    const doc = readFileSync(join(__dirname, '..', '..', 'docs', 'ops', 'anonymise-deleted-player-owner-steps.md'), 'utf8');
    const block = (marker: string, startsWith: string): string => {
      const from = doc.indexOf(marker);
      const rest = doc.slice(from);
      const re = /```sql\n([\s\S]*?)\n```/g;
      for (let mt = re.exec(rest); mt; mt = re.exec(rest)) if (mt[1]!.trimStart().startsWith(startsWith)) return mt[1]!;
      throw new Error(`block not found: ${marker}`);
    };
    const step4 = block('**4. ', 'select count(*) as accounts_done');
    const step1 = block('**1. ', 'select');
    const step3 = block('**3. ', 'select');

    it('step 4 returns a shrinking count with a limit smaller than the number of deleted accounts, reaches 0, and leaves no deleted id', () => {
      const limit = Number(/limit (\d+)/.exec(step4)![1]);
      const n = limit + 7; // more deleted accounts than one batch
      const live = randomUUID(); addUser(live);
      const ids = Array.from({ length: n }, () => randomUUID());
      const matches = ids.map(() => randomUUID());
      ids.forEach((id, i) => { addUser(id); insertLog({ matchId: matches[i]!, seats: [{ id: 'a', userId: id, username: `bf_${i}` }, { id: 'b', userId: live, username: 'bf_live' }] }); });
      ids.forEach((id) => deleteUser(id));
      // the doc's own before-query runs and sees at least these accounts
      const before = psql(step1);
      const [applied, rowsBefore, acctsBefore] = before.split('|').map(Number);
      expect(applied).toBe(1);
      expect(rowsBefore).toBeGreaterThanOrEqual(n);
      expect(acctsBefore).toBeGreaterThanOrEqual(n);
      const counts: number[] = [];
      for (let i = 0; i < 10; i++) {
        const c = Number(psql(step4));
        counts.push(c);
        if (c === 0) break;
      }
      expect(counts[0]).toBe(limit);           // a full batch
      expect(counts[1]).toBeGreaterThanOrEqual(7); // the rest (plus any unrelated leftovers)
      expect(counts[counts.length - 1]).toBe(0);
      expect(counts.length).toBeGreaterThanOrEqual(3);
      for (let i = 1; i < counts.length; i++) expect(counts[i]).toBeLessThanOrEqual(counts[i - 1]!);
      expect(psql(`select count(*) from public.room_match_logs where match_id in (${matches.map(q).join(',')}) and participant_user_ids && ${q(`{${ids.join(',')}}`)}::uuid[]`)).toBe('0');
      const after = psql(step1);
      expect(after).toBe('1|0|0'); // the doc's after-query agrees with step 4: nothing left to clean
      expect(psql(step3)).toBe('3|t|f|f|t|1');
      psql(`delete from public.room_match_logs where match_id in (${matches.map(q).join(',')}); delete from auth.users where id = ${q(live)};`);
    }, 60_000);
  });

  it('cleans up its test rows', () => {
    psql(`delete from public.room_match_logs where match_id in (${[logA, logB, logC].map(q).join(',')}); delete from public.mp_authority_events where room_code = 'RX1'; delete from auth.users where id in (${q(u1)}, ${q(u2)}, ${q(u3)});`);
  });
});
