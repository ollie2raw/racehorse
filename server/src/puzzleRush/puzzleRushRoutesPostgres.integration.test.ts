/**
 * Puzzle Rush end to end against REAL PostgreSQL: the real routes (`registerPuzzleRushRoutes`), the real store
 * (`puzzleRushStore`), the real grading and selection code, and the real schema (base 2026-08-20 migration + the
 * Rush repair/expand migrations). Only the HTTP hop to PostgREST is replaced: `supabaseFetch` is answered by a small
 * adapter that turns the exact request paths the store builds into SQL on the isolated test database, so a wrong column
 * name, a wrong RPC name or a wrong RPC argument name fails here exactly as it would against PostgREST.
 *
 * Runs only with RACEHORSE_REMEDIATION_TEST_DATABASE_URL pointing at an isolated localhost database
 * (127.0.0.1:55432 or :55439 / racehorse_remediation) whose Rush schema is applied; see server/test/fixtures/README.md.
 * The `service_role` there must bypass RLS, as it does on Supabase (`alter role service_role bypassrls`); the first test checks it.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { validateDailyPuzzleSubmission } from '../dailyPuzzleSubmissionValidation';
import { createHighScorePuzzle } from '../generatePuzzles';
import { getLegalMoves } from '../game/engine';
import { DEFAULT_CONFIG, type GameState } from '../game/types';

const url = process.env.RACEHORSE_REMEDIATION_TEST_DATABASE_URL;
const allowed = Boolean(url && /^postgres(?:ql)?:\/\/[^/]*127\.0\.0\.1:(?:55432|55439)\/racehorse_remediation$/.test(url));
const psqlBin = process.env.PSQL_BIN || 'psql';

const shared = vi.hoisted(() => ({ currentUser: '' as string, rpcCalls: [] as string[], tablesWritten: [] as string[] }));

vi.mock('../platform/auth/supabaseAuth', () => ({ getAuthenticatedUserId: vi.fn(async () => shared.currentUser) }));
vi.mock('../http/stores/dailyPuzzleStore', () => ({ getUsernameForUserId: vi.fn(async () => 'rush-tester') }));
vi.mock('../supabaseUtils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../supabaseUtils')>()),
  supabaseFetch: (path: string, init?: { method?: string; body?: string }) => postgrestToSql(path, init),
}));

import { registerPuzzleRushRoutes } from '../http/routes/puzzleRush';

// ─── PostgREST adapter (exactly the request shapes puzzleRushStore builds) ────────────────────────────────────────

const IDENT = /^[a-z_][a-z0-9_]*$/;
const lit = (value: string) => `'${value.replaceAll("'", "''")}'`;

function exec(role: 'service_role' | null, ...statements: string[]): string {
  if (!url || !allowed) throw new Error('Refusing nonlocal test database');
  const args = ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-At', url];
  if (role) args.push('-c', `set role ${role}`);
  for (const statement of statements) args.push('-c', statement);
  try {
    return execFileSync(psqlBin, args, { encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (error) {
    const stderr = String((error as { stderr?: Buffer | string }).stderr ?? error);
    const message = stderr.split('\n').find((line) => line.startsWith('ERROR:'))?.replace(/^ERROR:\s+/, '') ?? stderr;
    const code = /duplicate key/.test(message) ? '23505' : /column .* does not exist/.test(message) ? '42703'
      : /function .* does not exist/.test(message) ? '42883' : /relation .* does not exist/.test(message) ? '42P01' : 'P0001';
    throw new Error(`Supabase request failed: ${code === '23505' ? 409 : 400} ${JSON.stringify({ code, message })}`);
  }
}

function where(params: URLSearchParams): string {
  const clauses: string[] = [];
  for (const [key, raw] of params) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(key)) continue;
    if (!IDENT.test(key)) throw new Error(`bad filter column ${key}`);
    const dot = raw.indexOf('.');
    const op = raw.slice(0, dot);
    const value = raw.slice(dot + 1);
    if (op === 'eq') clauses.push(`${key} = ${lit(value)}`);
    else if (op === 'is') clauses.push(`${key} is ${value}`);
    else if (op === 'in') clauses.push(`${key} in (${value.replace(/^\(|\)$/g, '').split(',').map(lit).join(',')})`);
    else throw new Error(`unsupported filter ${key}=${raw}`);
  }
  return clauses.length ? ` where ${clauses.join(' and ')}` : '';
}

function orderBy(params: URLSearchParams): string {
  const order = params.get('order');
  if (!order) return '';
  return ' order by ' + order.split(',').map((part) => {
    const [col, dir = 'asc'] = part.split('.');
    if (!IDENT.test(col!)) throw new Error(`bad order column ${col}`);
    return `${col} ${dir === 'desc' ? 'desc' : 'asc'}`;
  }).join(', ');
}

function postgrestToSql(path: string, init?: { method?: string; body?: string }): Promise<unknown> {
  return Promise.resolve().then(() => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const parsed = new URL(path, 'http://postgrest.invalid');
    const rest = parsed.pathname.replace(/^\/rest\/v1\//, '');
    const params = parsed.searchParams;

    if (rest.startsWith('rpc/')) {
      const fn = rest.slice(4);
      if (!IDENT.test(fn)) throw new Error(`bad rpc ${fn}`);
      shared.rpcCalls.push(fn);
      const body = JSON.parse(init?.body ?? '{}') as Record<string, unknown>;
      const sig = JSON.parse(run(
        `select coalesce(json_agg(json_build_object('name', a.n, 'type', format_type(a.t, null)) order by a.o), '[]') ` +
        `from pg_proc p, unnest(p.proargnames, string_to_array(p.proargtypes::text, ' ')::oid[]) with ordinality as a(n, t, o) ` +
        `where p.proname = ${lit(fn)} and p.pronamespace = 'public'::regnamespace`,
      )) as Array<{ name: string; type: string }>;
      if (sig.length === 0) throw new Error(`Supabase request failed: 404 {"code":"PGRST202","message":"no function ${fn}"}`);
      const names = new Set(sig.map((arg) => arg.name));
      for (const key of Object.keys(body)) {
        if (!names.has(key)) throw new Error(`Supabase request failed: 404 {"code":"PGRST202","message":"${fn} has no argument ${key}"}`);
      }
      const args = sig.map((arg) => {
        if (!(arg.name in body)) throw new Error(`Supabase request failed: 404 {"code":"PGRST202","message":"${fn} missing ${arg.name}"}`);
        const value = body[arg.name];
        const text = value === null || value === undefined ? 'null'
          : /^jsonb?$/.test(arg.type) ? lit(JSON.stringify(value)) : lit(String(value));
        return `${arg.name} => ${text}::${arg.type}`;
      });
      const out = run(`select to_json(public.${fn}(${args.join(', ')}))`);
      return out ? JSON.parse(out) : undefined;
    }

    const table = rest;
    if (!IDENT.test(table)) throw new Error(`bad table ${table}`);
    if (method === 'GET') {
      const select = (params.get('select') ?? '*').split(',').map((col) => {
        if (col !== '*' && !IDENT.test(col)) throw new Error(`bad select column ${col}`);
        return col;
      }).join(', ');
      const limit = params.get('limit') ? ` limit ${Number(params.get('limit'))}` : '';
      const offset = params.get('offset') ? ` offset ${Number(params.get('offset'))}` : '';
      return JSON.parse(run(
        `select coalesce(json_agg(t), '[]') from (select ${select} from public.${table}${where(params)}${orderBy(params)}${limit}${offset}) t`,
      ));
    }
    if (method === 'POST') {
      shared.tablesWritten.push(table);
      const rows = JSON.parse(init?.body ?? '[]') as Array<Record<string, unknown>>;
      const cols = Object.keys(rows[0] ?? {});
      cols.forEach((col) => { if (!IDENT.test(col)) throw new Error(`bad insert column ${col}`); });
      return JSON.parse(run(
        `with ins as (insert into public.${table} (${cols.join(', ')}) select ${cols.join(', ')} from ` +
        `json_populate_recordset(null::public.${table}, ${lit(JSON.stringify(rows))}::json) returning *) ` +
        `select coalesce(json_agg(ins), '[]') from ins`,
      ));
    }
    if (method === 'PATCH') {
      shared.tablesWritten.push(table);
      const body = JSON.parse(init?.body ?? '{}') as Record<string, unknown>;
      const sets = Object.entries(body).map(([col, value]) => {
        if (!IDENT.test(col)) throw new Error(`bad update column ${col}`);
        return `${col} = ${value === null ? 'null' : lit(String(value))}`;
      });
      run(`update public.${table} set ${sets.join(', ')}${where(params)}`);
      return undefined;
    }
    throw new Error(`unsupported method ${method} ${path}`);
  });
}

/** What the server does: as the service role, like PostgREST with the service key. */
const run = (...statements: string[]) => exec('service_role', ...statements);

// ─── Route harness ────────────────────────────────────────────────────────────────────────────────────────────────

type Handler = (req: unknown, res: unknown) => Promise<void>;
type Reply = { statusCode: number; body: any };

const handlers = new Map<string, Handler>();
function mount() {
  const app = {
    post: (path: string, ...fns: Handler[]) => handlers.set(`POST ${path}`, fns[fns.length - 1] as Handler),
    get: (path: string, ...fns: Handler[]) => handlers.set(`GET ${path}`, fns[fns.length - 1] as Handler),
  };
  registerPuzzleRushRoutes(app as never);
}

async function call(path: string, body: unknown = {}): Promise<Reply> {
  const handler = handlers.get(`POST ${path}`);
  if (!handler) throw new Error(`no handler for ${path}`);
  const reply: Reply = { statusCode: 200, body: undefined };
  const res = { status(code: number) { reply.statusCode = code; return res; }, json(b: unknown) { reply.body = b; return res; } };
  await handler({ headers: {}, body }, res);
  return reply;
}

/** Test setup and assertions read and write as the database owner. */
const q = (query: string) => exec(null, query);
const rows = (query: string) => JSON.parse(exec(null, `select coalesce(json_agg(t), '[]') from (${query}) t`)) as any[];

// ─── Pool seeding (real generated puzzles, each with a known one-move solution) ───────────────────────────────────

type Seeded = { id: string; line: Array<{ tile: unknown; position: string }> };
const seeded = new Map<string, Seeded>();

function seedPool(count: number): void {
  const tiers = ['quick_line', 'tactical_setup', 'master_chain'];
  let seed = 0;
  while (seeded.size < count) {
    seed += 1;
    if (seed > 400) throw new Error('could not generate enough puzzles');
    let generated: ReturnType<typeof createHighScorePuzzle>;
    try { generated = createHighScorePuzzle(`rush-e2e:${seed}`, seed, 3, 4, 5); } catch { continue; }
    const hand = generated.startingHand;
    const state = {
      config: { ...DEFAULT_CONFIG, tilesPerPlayer: hand.length, deadTileCount: 0, winningScore: 999 },
      playerIds: ['you', 'bot'],
      players: { you: { id: 'you', hand, score: 0 }, bot: { id: 'bot', hand: [], score: 0 } },
      board: generated.startingBoard, boneyard: [], deadTiles: [], currentPlayerIndex: 0, handNumber: 1,
      handOpen: true, handOver: false, gameOver: false, winnerId: null, consecutivePasses: 0, sequence: 0,
    } as GameState;
    // The best one-move line, scored by the same validator grading uses, so the puzzle is genuinely solvable in the test.
    let best: { line: Seeded['line']; score: number } | null = null;
    for (const move of getLegalMoves(state, 'you')) {
      if (move.type !== 'play') continue;
      const line = [{ tile: move.tile, position: move.position }];
      try {
        const score = validateDailyPuzzleSubmission({
          slot: { startingBoard: generated.startingBoard, startingHand: hand, bestPossibleScore: 1 } as never,
          submittedLine: line as never, elapsedSeconds: 0,
        }).rawScore;
        if (!best || score > best.score) best = { line, score };
      } catch { /* an illegal-by-validator line is simply not the best */ }
    }
    if (!best || best.score <= 0) continue;
    const id = randomUUID();
    const tier = tiers[seeded.size % 3]!;
    q(`insert into public.puzzle_pool (id, source, source_puzzle_id, starting_board, starting_hand, max_moves, puzzle_type, tier, deal_size, target_score, best_possible_score, difficulty_score, play_count, enabled) ` +
      `values (${lit(id)}, 'daily_puzzles', null, ${lit(JSON.stringify(generated.startingBoard))}::jsonb, ${lit(JSON.stringify(hand))}::jsonb, 1, 'one_turn_high_score', ${lit(tier)}, 14, 999, ${best.score}, ${100 + seeded.size}, 0, true)`);
    seeded.set(id, { id, line: best.line });
  }
}

// ─── The scenarios ────────────────────────────────────────────────────────────────────────────────────────────────

describe.skipIf(!allowed)('Puzzle Rush start, report, completion and a following run (real PostgreSQL)', () => {
  const user = randomUUID();
  const legacyUser = randomUUID();
  let firstRunId = '';
  let assigned: string[] = [];

  beforeAll(() => {
    q(`insert into auth.users (id) values (${lit(user)}), (${lit(legacyUser)})`);
    seedPool(24);
    mount();
    shared.currentUser = user;
  });

  afterAll(() => {
    q(`delete from public.rush_runs where user_id in (${lit(user)}, ${lit(legacyUser)})`);
    q(`delete from public.puzzle_pool where id in (${[...seeded.keys()].map(lit).join(',') || "''"})`);
    q(`delete from auth.users where id in (${lit(user)}, ${lit(legacyUser)})`);
  });

  it('the test database behaves like Supabase for the service role (RLS bypass) and has the repaired schema', () => {
    expect(rows(`select rolbypassrls from pg_roles where rolname = 'service_role'`)[0]?.rolbypassrls).toBe(true);
    const cols = rows(`select table_name, column_name from information_schema.columns where table_schema = 'public' and table_name in ('rush_runs','rush_run_puzzles')`)
      .map((r) => `${r.table_name}.${r.column_name}`);
    for (const needed of [
      'rush_runs.run_date', 'rush_runs.is_official', 'rush_runs.assigned_puzzle_ids', 'rush_runs.completion_claimed_at',
      'rush_runs.completion_client_score', 'rush_run_puzzles.stage_reached_key',
    ]) expect(cols).toContain(needed);
    const fns = rows(`select proname from pg_proc where pronamespace = 'public'::regnamespace and proname in ('record_rush_report_v2','claim_rush_completion_v2','finalize_rush_run_v2','invalidate_unassigned_rush_run_v2')`).map((r) => r.proname);
    expect(fns.sort()).toEqual(['claim_rush_completion_v2', 'finalize_rush_run_v2', 'invalidate_unassigned_rush_run_v2', 'record_rush_report_v2']);
  });

  it('start creates an official, assigned run and ships exactly the assigned puzzles in order', async () => {
    const reply = await call('/api/puzzle-rush/start');
    expect(reply.statusCode).toBe(200);
    expect(reply.body.ok).toBe(true);
    expect(reply.body.replayed).toBe(false);
    firstRunId = reply.body.run.id;
    assigned = reply.body.run.assignedPuzzleIds;
    expect(assigned.length).toBeGreaterThan(0);
    expect(assigned.length).toBeLessThanOrEqual(15);
    expect(reply.body.puzzles.map((p: { puzzleId: string }) => p.puzzleId)).toEqual(assigned);
    expect(JSON.stringify(reply.body)).not.toMatch(/best_?possible_?score/i);
    const [row] = rows(`select status, is_official, run_date::text as run_date, assigned_puzzle_ids::text[] as ids from public.rush_runs where id = ${lit(firstRunId)}`);
    expect(row.status).toBe('in_progress');
    expect(row.is_official).toBe(true);
    expect(row.run_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(row.ids).toEqual(assigned);
  });

  it('starting again while the run is open replays the same run and the same puzzles', async () => {
    const reply = await call('/api/puzzle-rush/start');
    expect(reply.statusCode).toBe(200);
    expect(reply.body.replayed).toBe(true);
    expect(reply.body.run.id).toBe(firstRunId);
    expect(reply.body.puzzles.map((p: { puzzleId: string }) => p.puzzleId)).toEqual(assigned);
    expect(rows(`select id from public.rush_runs where user_id = ${lit(user)}`)).toHaveLength(1);
  });

  it('reports puzzles through record_rush_report_v2, idempotently, and rejects a puzzle that is not the assigned one', async () => {
    const stages = ['warm_up', 'warm_up', 'building'];
    for (let ordinal = 1; ordinal <= 3; ordinal += 1) {
      const puzzleId = assigned[ordinal - 1]!;
      const body = { runId: firstRunId, puzzleId, ordinal, clientRawScore: 0, submittedLine: seeded.get(puzzleId)!.line, stageReachedKey: stages[ordinal - 1] };
      const reply = await call('/api/puzzle-rush/report', body);
      expect(reply.statusCode).toBe(200);
      expect(reply.body.recorded).toEqual({ ordinal, puzzleId });
    }
    const again = await call('/api/puzzle-rush/report', { runId: firstRunId, puzzleId: assigned[0], ordinal: 1, clientRawScore: 0, submittedLine: seeded.get(assigned[0]!)!.line });
    expect(again.statusCode).toBe(200);
    const wrong = await call('/api/puzzle-rush/report', { runId: firstRunId, puzzleId: assigned[5], ordinal: 1, clientRawScore: 0, submittedLine: [] });
    expect(wrong.statusCode).toBe(409);
    const stored = rows(`select ordinal, puzzle_id::text as puzzle_id, stage_reached_key from public.rush_run_puzzles where run_id = ${lit(firstRunId)} order by ordinal`);
    expect(stored.map((r) => r.ordinal)).toEqual([1, 2, 3]);
    expect(stored.map((r) => r.stage_reached_key)).toEqual(['warm_up', 'warm_up', 'building']);
  });

  it('completion claims, grades the replayed lines, finalizes, and a duplicate completion returns the stored result', async () => {
    // A one-move solve inside the same second would trip the anti-cheat floor (run_too_fast); age the run, as a real one is.
    q(`update public.rush_runs set started_at = now() - interval '5 seconds' where id = ${lit(firstRunId)}`);
    const reply = await call('/api/puzzle-rush/complete', { runId: firstRunId, clientReportedScore: 0 });
    expect(reply.statusCode).toBe(200);
    expect(reply.body.ok).toBe(true);
    expect(reply.body.replayed).toBe(false);
    expect(reply.body.invalidated).toBe(false);
    expect(reply.body.run.status).toBe('completed');
    expect(reply.body.authoritativeScore).toBeGreaterThan(0);
    expect(reply.body.run.puzzlesSolved).toBe(3);
    const [run] = rows(`select status, total_score, puzzles_solved, completion_claimed_at is not null as claimed, ended_at = completion_claimed_at as ended_at_claim from public.rush_runs where id = ${lit(firstRunId)}`);
    expect(run).toMatchObject({ status: 'completed', puzzles_solved: 3, claimed: true, ended_at_claim: true });
    expect(run.total_score).toBe(reply.body.authoritativeScore);
    expect(rows(`select graded_at from public.rush_run_puzzles where run_id = ${lit(firstRunId)} and graded_at is null`)).toHaveLength(0);

    const duplicate = await call('/api/puzzle-rush/complete', { runId: firstRunId, clientReportedScore: 0 });
    expect(duplicate.statusCode).toBe(200);
    expect(duplicate.body.replayed).toBe(true);
    expect(duplicate.body.run.totalScore).toBe(reply.body.authoritativeScore);
  });

  it('a report after completion is refused', async () => {
    const reply = await call('/api/puzzle-rush/report', { runId: firstRunId, puzzleId: assigned[3], ordinal: 4, clientRawScore: 0, submittedLine: [] });
    expect(reply.statusCode).toBe(409);
  });

  it('a subsequent run starts fresh (unofficial: the day\'s official slot is used) and completes', async () => {
    const reply = await call('/api/puzzle-rush/start');
    expect(reply.statusCode).toBe(200);
    expect(reply.body.replayed).toBe(false);
    const secondId = reply.body.run.id;
    expect(secondId).not.toBe(firstRunId);
    expect(reply.body.run.assignedPuzzleIds.length).toBeGreaterThan(0);
    expect(rows(`select is_official from public.rush_runs where id = ${lit(secondId)}`)[0].is_official).toBe(false);
    expect(rows(`select id from public.rush_runs where user_id = ${lit(user)} and is_official`)).toHaveLength(1);

    const done = await call('/api/puzzle-rush/complete', { runId: secondId, clientReportedScore: 0 });
    expect(done.statusCode).toBe(200);
    expect(done.body.run.status).toBe('completed');
    expect(rows(`select id from public.rush_runs where user_id = ${lit(user)} and status = 'in_progress'`)).toHaveLength(0);
  });

  it('an over-reported score invalidates the run instead of crediting it', async () => {
    const start = await call('/api/puzzle-rush/start');
    const runId = start.body.run.id;
    const done = await call('/api/puzzle-rush/complete', { runId, clientReportedScore: 99_999 });
    expect(done.statusCode).toBe(200);
    expect(done.body.invalidated).toBe(true);
    expect(done.body.invalidatedReason).toBe('client_score_mismatch');
    expect(done.body.authoritativeScore).toBe(0);
  });

  it('an unreadable puzzle pool is a server error, never the empty-pool 409, and creates no run', async () => {
    shared.currentUser = user;
    const before = rows(`select id from public.rush_runs where user_id = ${lit(user)}`).length;
    q('revoke select on public.puzzle_pool from service_role');
    try {
      const reply = await call('/api/puzzle-rush/start');
      expect(reply.statusCode).toBe(500);
      expect(reply.body.error).not.toBe('Puzzle Rush pool is empty.');
    } finally {
      q('grant select on public.puzzle_pool to service_role');
    }
    expect(rows(`select id from public.rush_runs where user_id = ${lit(user)}`)).toHaveLength(before);
    const recovered = await call('/api/puzzle-rush/start');
    expect(recovered.statusCode).toBe(200);
  });

  it('an open run created by the old, unassigning writer is invalidated and replaced by an assigned one on start', async () => {
    shared.currentUser = legacyUser;
    const legacyRun = randomUUID();
    q(`insert into public.rush_runs (id, user_id, status, run_date, is_official) values (${lit(legacyRun)}, ${lit(legacyUser)}, 'in_progress', current_date, true)`);
    const reply = await call('/api/puzzle-rush/start');
    expect(reply.statusCode).toBe(200);
    expect(reply.body.replayed).toBe(false);
    expect(reply.body.run.id).not.toBe(legacyRun);
    expect(reply.body.run.assignedPuzzleIds.length).toBeGreaterThan(0);
    const [legacy] = rows(`select status, invalidated_reason, is_official from public.rush_runs where id = ${lit(legacyRun)}`);
    expect(legacy).toMatchObject({ status: 'invalidated', invalidated_reason: 'assignment_not_recorded', is_official: false });
  });

  it('every write the run lifecycle made went through the four v2 RPCs (plus the run insert), nothing else', () => {
    expect(new Set(shared.rpcCalls)).toEqual(new Set([
      'record_rush_report_v2', 'claim_rush_completion_v2', 'finalize_rush_run_v2', 'invalidate_unassigned_rush_run_v2',
    ]));
    expect(new Set(shared.tablesWritten)).toEqual(new Set(['rush_runs', 'puzzle_pool']));
  });
});
