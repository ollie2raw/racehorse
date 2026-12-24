// Pins the wiring of the per-puzzle server clock in POST /complete: the report's server receipt time is mapped to seconds since the run's
// server-stamped start, and the two switches are read from the environment at grading time.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ getRun: vi.fn(), claim: vi.fn(), finalize: vi.fn(), list: vi.fn(), grade: vi.fn() }));

vi.mock('@sentry/node', () => ({ captureException: vi.fn() }));
vi.mock('../../platform/auth/supabaseAuth', () => ({ getAuthenticatedUserId: vi.fn(async () => 'user-1') }));
vi.mock('../validation', () => ({ validateBody: () => (_req: unknown, _res: unknown, next: () => void) => next() }));
vi.mock('../stores/dailyPuzzleStore', () => ({ getUsernameForUserId: vi.fn() }));
vi.mock('../stores/homeCompletionDates', () => ({ listCompletedPuzzleRushDatesForUser: vi.fn() }));
vi.mock('../../puzzleRush/grading', () => ({ gradeRun: h.grade }));
vi.mock('../stores/puzzleRushStore', () => ({
  createRushRun: vi.fn(), claimRushRunCompletion: h.claim, finalizeRushRun: h.finalize, hasOfficialRushRunForDate: vi.fn(),
  getOfficialRushRunStatusForDate: vi.fn(), getRushRunById: h.getRun, invalidateUnassignedRushRun: vi.fn(),
  incrementPuzzlePoolPlayCounts: vi.fn(), fetchRankedRushLeaderboard: vi.fn(), listCompletedRushRuns: vi.fn(),
  listCompletedRushRunsForUser: vi.fn(), listOfficialRushRunsForDate: vi.fn(), listPuzzlePoolCandidates: vi.fn(),
  listPuzzlePoolEntriesByIds: vi.fn(async () => []), listRushRunPuzzles: h.list, recordReportedRushPuzzle: vi.fn(),
}));

import { registerPuzzleRushRoutes, rushUpperClockMode } from './puzzleRush';
import { normalizeRushRun } from '../../puzzleRush/types';

type Handler = (req: unknown, res: unknown) => Promise<void>;
const runRow = (over: Record<string, unknown> = {}) => ({
  id: 'run-1', user_id: 'user-1', username: 'p', status: 'in_progress', started_at: '2030-01-01T00:00:00Z', ended_at: null,
  total_score: 0, puzzles_solved: 0, client_reported_score: 0, invalidated_reason: null, config_version: 1,
  run_date: '2030-01-01', is_official: true, assigned_puzzle_ids: ['p1'], completion_claimed_at: '2030-01-01T00:01:00Z',
  completion_client_score: 0, ...over,
}) as never;

async function complete() {
  const routes = new Map<string, Handler>();
  const app = { post: (p: string, ...hs: Handler[]) => routes.set(p, hs[hs.length - 1] as Handler), get: () => undefined };
  registerPuzzleRushRoutes(app as never);
  const res = { statusCode: 200, body: undefined as any, status(c: number) { res.statusCode = c; return res; }, json(b: unknown) { res.body = b; return res; } };
  await (routes.get('/api/puzzle-rush/complete') as Handler)({ headers: {}, body: { runId: 'run-1', clientReportedScore: 0 } }, res);
  return res;
}

describe('POST /complete wires the per-puzzle clock', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.getRun.mockResolvedValue(normalizeRushRun(runRow()));
    h.claim.mockResolvedValue({ outcome: 'claimed', run: normalizeRushRun(runRow()) });
    h.list.mockResolvedValue([{ ordinal: 1, puzzleId: 'p1', submittedLine: [], clientRawScore: 0, clientReportedAt: '2030-01-01T00:00:42.500Z' }]);
    h.grade.mockReturnValue({ valid: true, totalScore: 0, puzzlesSolved: 0, invalidatedReason: null, puzzles: [], clockObservation: null });
    h.finalize.mockResolvedValue({ applied: true, run: normalizeRushRun(runRow({ status: 'completed' })) });
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('maps the server receipt time to seconds since the run start and passes the default modes (lower on, upper observe)', async () => {
    await complete();
    const arg = h.grade.mock.calls[0][0];
    expect(arg.reported[0].reportedAtSeconds).toBeCloseTo(42.5, 3);
    expect(arg.perPuzzleClock).toEqual({ lower: true, upper: 'observe' });
  });

  it('reads the switches from the environment', async () => {
    vi.stubEnv('RUSH_PER_PUZZLE_CLOCK_ENABLED', 'false');
    vi.stubEnv('RUSH_PER_PUZZLE_CLOCK_UPPER', 'enforce');
    await complete();
    expect(h.grade.mock.calls[0][0].perPuzzleClock).toEqual({ lower: false, upper: 'enforce' });
  });

  it('an unrecognised upper mode falls back to observe', () => {
    vi.stubEnv('RUSH_PER_PUZZLE_CLOCK_UPPER', 'yes');
    expect(rushUpperClockMode()).toBe('observe');
  });
});
