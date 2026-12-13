// Pins the /complete serializer chain: the client shows the "next run is
// practice" explanation only when run.isOfficial === true and run.runDate is
// today, so both fields must survive RPC row -> normalizeRushRun -> res.json
// for a normal completion, an invalidated one, and both replay paths.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  getRun: vi.fn(),
  claim: vi.fn(),
  finalize: vi.fn(),
}));

vi.mock('@sentry/node', () => ({ captureException: vi.fn() }));
vi.mock('../../platform/auth/supabaseAuth', () => ({ getAuthenticatedUserId: vi.fn(async () => 'user-1') }));
vi.mock('../validation', () => ({ validateBody: () => (_req: unknown, _res: unknown, next: () => void) => next() }));
vi.mock('../stores/dailyPuzzleStore', () => ({ getUsernameForUserId: vi.fn() }));
vi.mock('../stores/homeCompletionDates', () => ({ listCompletedPuzzleRushDatesForUser: vi.fn() }));
vi.mock('../../puzzleRush/grading', () => ({
  gradeRun: vi.fn(() => ({
    valid: false, totalScore: 0, puzzlesSolved: 0, invalidatedReason: 'client_score_mismatch', puzzles: [],
  })),
}));
vi.mock('../stores/puzzleRushStore', () => ({
  createRushRun: vi.fn(),
  claimRushRunCompletion: h.claim,
  finalizeRushRun: h.finalize,
  hasOfficialRushRunForDate: vi.fn(),
  getOfficialRushRunStatusForDate: vi.fn(),
  getRushRunById: h.getRun,
  invalidateUnassignedRushRun: vi.fn(),
  incrementPuzzlePoolPlayCounts: vi.fn(),
  fetchRankedRushLeaderboard: vi.fn(),
  listCompletedRushRuns: vi.fn(),
  listCompletedRushRunsForUser: vi.fn(),
  listOfficialRushRunsForDate: vi.fn(),
  listPuzzlePoolCandidates: vi.fn(),
  listPuzzlePoolEntriesByIds: vi.fn(async () => []),
  listRushRunPuzzles: vi.fn(async () => []),
  recordReportedRushPuzzle: vi.fn(),
}));

import { registerPuzzleRushRoutes } from './puzzleRush';
import { normalizeRushRun } from '../../puzzleRush/types';

type Handler = (req: unknown, res: unknown) => Promise<void>;

/** A rush_runs row exactly as to_jsonb(v_run) emits it from the RPCs. */
const row = (over: Record<string, unknown>) => ({
  id: 'run-1', user_id: 'user-1', username: 'p', status: 'in_progress',
  started_at: '2026-09-28T18:00:00Z', ended_at: null, total_score: 0, puzzles_solved: 0,
  client_reported_score: 0, invalidated_reason: null, config_version: 1,
  run_date: '2026-09-28', is_official: true, assigned_puzzle_ids: ['p1'],
  completion_claimed_at: '2026-09-28T18:02:00Z', completion_client_score: 500, ...over,
}) as never;

async function complete() {
  const routes = new Map<string, Handler>();
  const app = {
    post: (p: string, ...hs: Handler[]) => routes.set(p, hs[hs.length - 1] as Handler),
    get: (p: string, ...hs: Handler[]) => routes.set(p, hs[hs.length - 1] as Handler),
  };
  registerPuzzleRushRoutes(app as never);
  const res = { statusCode: 200, body: undefined as any, status(c: number) { res.statusCode = c; return res; }, json(b: unknown) { res.body = b; return res; } };
  await (routes.get('/api/puzzle-rush/complete') as Handler)(
    { headers: {}, body: { runId: 'run-1', clientReportedScore: 500 } }, res,
  );
  return res;
}

describe('POST /api/puzzle-rush/complete carries isOfficial and runDate on run', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.getRun.mockResolvedValue(normalizeRushRun(row({})));
    h.claim.mockResolvedValue({ outcome: 'claimed', run: normalizeRushRun(row({})) });
  });

  it('invalidated official run', async () => {
    h.finalize.mockResolvedValue({
      applied: true,
      run: normalizeRushRun(row({ status: 'invalidated', invalidated_reason: 'client_score_mismatch', client_reported_score: 500 })),
    });
    const res = await complete();
    expect(res.body).toMatchObject({ ok: true, replayed: false, invalidated: true });
    expect(res.body.run).toMatchObject({ status: 'invalidated', isOfficial: true, runDate: '2026-09-28' });
  });

  it('normal completed official run', async () => {
    h.finalize.mockResolvedValue({ applied: true, run: normalizeRushRun(row({ status: 'completed', total_score: 400 })) });
    const res = await complete();
    expect(res.body.run).toMatchObject({ status: 'completed', isOfficial: true, runDate: '2026-09-28' });
  });

  it('replay of an already-finished invalidated run (stored run branch)', async () => {
    h.getRun.mockResolvedValue(normalizeRushRun(row({ status: 'invalidated', invalidated_reason: 'run_duration_exceeded' })));
    const res = await complete();
    expect(res.body).toMatchObject({ ok: true, replayed: true });
    expect(res.body.run).toMatchObject({ status: 'invalidated', isOfficial: true, runDate: '2026-09-28' });
    expect(h.claim).not.toHaveBeenCalled();
  });

  it('replay via claim already_completed (race branch)', async () => {
    h.claim.mockResolvedValue({
      outcome: 'already_completed',
      run: normalizeRushRun(row({ status: 'invalidated', invalidated_reason: 'client_score_mismatch' })),
    });
    const res = await complete();
    expect(res.body.replayed).toBe(true);
    expect(res.body.run).toMatchObject({ isOfficial: true, runDate: '2026-09-28' });
  });

  it('replay via finalize already_completed (applied:false)', async () => {
    h.finalize.mockResolvedValue({ applied: false, run: normalizeRushRun(row({ status: 'invalidated' })) });
    const res = await complete();
    expect(res.body.replayed).toBe(true);
    expect(res.body.run).toMatchObject({ isOfficial: true, runDate: '2026-09-28' });
  });
});
