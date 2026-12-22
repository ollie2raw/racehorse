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
const MIGRATION = join(SUPABASE, 'migrations', '2026-12-22_anonymise_deleted_user.sql');
const ROLLBACK = join(SUPABASE, 'rollbacks', '2026-12-22_anonymise_deleted_user.sql');
const PLACEHOLDER = '00000000-0000-4000-8000-00000000de1e';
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
    insertLog({ matchId: logA, seats: [{ id: seatU1, userId: u1, username: nameU1 }, { id: 'seat-b', userId: u2, username: nameU2 }] });
    insertLog({ matchId: logB, seats: [{ id: 'seat-c', userId: u2, username: nameU2 }, { id: 'seat-d', userId: u3, username: nameU3 }] });
    insertLog({ matchId: logC, seats: [{ id: 'seat-e', userId: u1, username: nameU1 }, { id: 'seat-g', userId: null, username: 'Guest 7' }], status: 'abandoned' });
    for (const uid of [u1, u2]) {
      psql(`insert into public.mp_authority_events(event, room_code, payload) values ('private_move_log_verification_failed', 'RX1', ${lit({ userId: uid, reason: 'x' })});`);
    }
    expect(rowText(logA)).toContain(u1);
    expect(rowText(logA)).toContain(nameU1);
    expect(rowText(logC)).toContain(nameU1);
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

  it('the placeholder is a valid version-4 uuid (the log reader accepts it as a signed-in player)', () => {
    expect(PLACEHOLDER).toMatch(UUID_V4);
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
    expect(afterA.participant_user_ids).toEqual([PLACEHOLDER, u2]);
    expect(afterA.participants[0]).toEqual({ id: seatU1, username: 'Deleted player', userId: PLACEHOLDER, seatIndex: 0 });
    // the opponent is untouched
    expect(afterA.participants[1]).toEqual(beforeA.participants[1]);
    expect(afterA.events.filter((e: any) => e.actorUserId === u2)).toEqual(beforeA.events.filter((e: any) => e.actorUserId === u2));
    expect(afterA.events[0].actorUserId).toBe(PLACEHOLDER);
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
    expect(afterA.summary.note).toBe(`seat owner ${PLACEHOLDER}`); // an id inside free JSON is scrubbed too

    // a game with a guest: the deleted player is scrubbed, the guest is not
    const afterC = rowJson(logC);
    expect(rowText(logC)).not.toContain(u1);
    expect(afterC.participants[1]).toMatchObject({ username: 'Guest 7', userId: null });
    expect(afterC.status).toBe('abandoned');

    // a game the player was not in, and another player's authority event, are byte-for-byte unchanged
    expect(rowText(logB)).toBe(beforeB);
    const authority = psql("select payload ->> 'userId' from public.mp_authority_events where room_code = 'RX1' order by payload ->> 'userId'").split('\n');
    expect(authority).toContain(u2);
    expect(authority).toContain(PLACEHOLDER);
    expect(authority).not.toContain(u1);
  });

  it('is idempotent: a second run changes nothing and reports zero', () => {
    const before = [rowText(logA), rowText(logB), rowText(logC)];
    expect(anonymise(u1)).toEqual({ room_match_logs: 0, mp_authority_events: 0 });
    expect([rowText(logA), rowText(logB), rowText(logC)]).toEqual(before);
  });

  it('ignores null and the placeholder itself', () => {
    expect(JSON.parse(psql('select public.anonymise_deleted_user(null)'))).toEqual({ room_match_logs: 0, mp_authority_events: 0 });
    expect(anonymise(PLACEHOLDER)).toEqual({ room_match_logs: 0, mp_authority_events: 0 });
  });

  it('the migration is safe to run twice', () => {
    applyFile(MIGRATION);
    applyFile(MIGRATION);
    expect(fnExists()).toBe(true);
    expect(psql(`select has_function_privilege('authenticated', 'public.anonymise_deleted_user(uuid)', 'EXECUTE')`)).toBe('f');
  });

  it('the rollback drops the function (and is idempotent), keeping already-anonymised rows; re-applying restores it', () => {
    try {
      applyFile(ROLLBACK);
      applyFile(ROLLBACK);
      expect(fnExists()).toBe(false);
      expect(() => psql(`select public.anonymise_deleted_user(${q(u2)})`)).toThrow(/does not exist/);
      expect(rowText(logA)).not.toContain(u1);
      expect(rowText(logB)).toContain(u2);
    } finally {
      applyFile(MIGRATION);
    }
    expect(fnExists()).toBe(true);
  });

  it('cleans up its test rows', () => {
    psql(`delete from public.room_match_logs where match_id in (${[logA, logB, logC].map(q).join(',')}); delete from public.mp_authority_events where room_code = 'RX1';`);
  });
});
