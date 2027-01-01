import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  userId: 'user-1' as string | null,
  officialStatus: vi.fn(),
  completedRuns: vi.fn(),
  completedDates: vi.fn(),
  latestGuest: vi.fn(),
}));

vi.mock('@sentry/node', () => ({ captureException: vi.fn() }));
vi.mock('../../platform/auth/supabaseAuth', () => ({
  getAuthenticatedUserId: vi.fn(async () => {
    if (!h.userId) throw new Error('no auth');
    return h.userId;
  }),
}));
vi.mock('../stores/dailyPuzzleStore', () => ({ getUsernameForUserId: vi.fn(async () => 'player') }));
vi.mock('../stores/homeCompletionDates', () => ({
  listCompletedPuzzleRushDatesForUser: h.completedDates,
}));
vi.mock('../../shared/pacificDate', async (orig) => ({
  ...(await orig<typeof import('../../shared/pacificDate')>()),
  getPacificDateKey: () => '2026-09-28',
}));
vi.mock('../stores/puzzleRushStore', () => ({
  createRushRun: vi.fn(),
  claimRushRunCompletion: vi.fn(),
  finalizeRushRun: vi.fn(),
  hasOfficialRushRunForDate: vi.fn(),
  getOfficialRushRunStatusForDate: h.officialStatus,
  getLatestGuestRushRun: h.latestGuest,
  getRushRunById: vi.fn(),
  invalidateUnassignedRushRun: vi.fn(),
  incrementPuzzlePoolPlayCounts: vi.fn(),
  fetchRankedRushLeaderboard: vi.fn(),
  listCompletedRushRuns: vi.fn(),
  listCompletedRushRunsForUser: h.completedRuns,
  listOfficialRushRunsForDate: vi.fn(),
  listPuzzlePoolCandidates: vi.fn(),
  listPuzzlePoolEntriesByIds: vi.fn(),
  listRushRunPuzzles: vi.fn(),
  recordReportedRushPuzzle: vi.fn(),
}));

import { registerPuzzleRushRoutes } from './puzzleRush';

type Handler = (req: unknown, res: unknown) => Promise<void>;

async function callToday() {
  const routes = new Map<string, Handler>();
  const app = {
    post: (p: string, ...hs: Handler[]) => routes.set(p, hs[hs.length - 1] as Handler),
    get: (p: string, ...hs: Handler[]) => routes.set(p, hs[hs.length - 1] as Handler),
  };
  registerPuzzleRushRoutes(app as never);
  const res = { statusCode: 200, body: undefined as unknown, status(c: number) { res.statusCode = c; return res; }, json(b: unknown) { res.body = b; return res; } };
  await (routes.get('/api/puzzle-rush/today') as Handler)({ headers: {} }, res);
  return res;
}

const completedOfficial = {
  id: 'r1', userId: 'user-1', status: 'completed', totalScore: 300, puzzlesSolved: 3,
  runDate: '2026-09-28', isOfficial: true,
};

describe('GET /api/puzzle-rush/today officialRunStatus', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.userId = 'user-1';
    h.completedRuns.mockResolvedValue([]);
    h.completedDates.mockResolvedValue([]);
    h.officialStatus.mockResolvedValue('none');
    h.latestGuest.mockResolvedValue(null);
  });

  it('invalidated official run: status invalidated, playedToday/officialRunComplete unchanged (false)', async () => {
    h.officialStatus.mockResolvedValue('invalidated');
    const res = await callToday();
    expect(res.body).toMatchObject({
      ok: true, runDate: '2026-09-28', playedToday: false, officialRunComplete: false, officialRunStatus: 'invalidated',
    });
    expect(h.officialStatus).toHaveBeenCalledWith('user-1', '2026-09-28');
  });

  it('completed official run: status completed and existing fields as before', async () => {
    h.officialStatus.mockResolvedValue('completed');
    h.completedRuns.mockResolvedValue([completedOfficial]);
    h.completedDates.mockResolvedValue(['2026-09-28']);
    const res = await callToday();
    expect(res.body).toMatchObject({
      personalBest: 300, playedToday: true, officialRunComplete: true, officialRunStatus: 'completed',
    });
  });

  it('in-progress official run: status in_progress', async () => {
    h.officialStatus.mockResolvedValue('in_progress');
    const res = await callToday();
    expect(res.body).toMatchObject({ playedToday: false, officialRunComplete: false, officialRunStatus: 'in_progress' });
  });

  it('no official run (unofficial-only or none): status none', async () => {
    h.completedRuns.mockResolvedValue([{ ...completedOfficial, isOfficial: false }]);
    h.completedDates.mockResolvedValue(['2026-09-28']);
    const res = await callToday();
    expect(res.body).toMatchObject({ playedToday: true, officialRunComplete: false, officialRunStatus: 'none' });
  });

  it('shows the converted owner their last guest result without competitive credit', async () => {
    const latestGuestRun = { runDate: '2026-09-28', totalScore: 900 };
    h.latestGuest.mockResolvedValue(latestGuestRun);
    const res = await callToday();
    expect(h.latestGuest).toHaveBeenCalledWith('user-1');
    expect(res.body).toMatchObject({
      latestGuestRun, personalBest: null, playedToday: false, streakDays: 0, officialRunStatus: 'none',
    });
  });

  it('signed out: status none, no store lookups', async () => {
    h.userId = null;
    const res = await callToday();
    expect(h.latestGuest).not.toHaveBeenCalled();
    expect(res.body).toEqual({
      ok: true, runDate: '2026-09-28', personalBest: null, streakDays: 0,
      playedToday: false, officialRunComplete: false, officialRunStatus: 'none',
    });
    expect(h.officialStatus).not.toHaveBeenCalled();
  });
});
