import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({
  listPuzzlePoolCandidates: vi.fn(),
  hasOfficialRushRunForDate: vi.fn(),
  createRushRun: vi.fn(),
}));
const captured = vi.hoisted(() => ({ captureException: vi.fn() }));

vi.mock('@sentry/node', () => ({ captureException: captured.captureException }));
const isGuest = vi.hoisted(() => vi.fn(async () => false));
vi.mock('../../platform/auth/supabaseAuth', () => ({ getAuthenticatedUserId: vi.fn(async () => 'user-1'), isGuestBearerToken: isGuest }));
vi.mock('../stores/dailyPuzzleStore', () => ({ getUsernameForUserId: vi.fn(async () => 'player') }));
vi.mock('../../puzzleRush/difficulty', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../puzzleRush/difficulty')>()),
  selectRunPuzzles: vi.fn(() => ({
    puzzles: [{ puzzleId: 'p1', stageKey: 'warmup' }], fallbacks: [], shortfall: 0, requestedCount: 1,
  })),
}));
vi.mock('../stores/puzzleRushStore', () => ({
  createRushRun: store.createRushRun,
  claimRushRunCompletion: vi.fn(),
  finalizeRushRun: vi.fn(),
  hasOfficialRushRunForDate: store.hasOfficialRushRunForDate,
  getRushRunById: vi.fn(),
  invalidateUnassignedRushRun: vi.fn(),
  incrementPuzzlePoolPlayCounts: vi.fn(),
  fetchRankedRushLeaderboard: vi.fn(),
  listCompletedRushRuns: vi.fn(),
  listCompletedRushRunsForUser: vi.fn(),
  listOfficialRushRunsForDate: vi.fn(),
  listPuzzlePoolCandidates: store.listPuzzlePoolCandidates,
  listPuzzlePoolEntriesByIds: vi.fn(),
  listRushRunPuzzles: vi.fn(),
  recordReportedRushPuzzle: vi.fn(),
}));

import { registerPuzzleRushRoutes } from './puzzleRush';

type Handler = (req: unknown, res: unknown) => Promise<void>;

function startHandler(): Handler {
  const routes = new Map<string, Handler>();
  const app = {
    post: (path: string, ...handlers: Handler[]) => routes.set(path, handlers[handlers.length - 1] as Handler),
    get: (path: string, ...handlers: Handler[]) => routes.set(path, handlers[handlers.length - 1] as Handler),
  };
  registerPuzzleRushRoutes(app as never);
  return routes.get('/api/puzzle-rush/start') as Handler;
}

function fakeRes() {
  const res = { statusCode: 200, body: undefined as unknown, status(code: number) { res.statusCode = code; return res; }, json(b: unknown) { res.body = b; return res; } };
  return res;
}

const missingColumn = new Error(
  `Supabase request failed: 400 {"code":"PGRST204","message":"Could not find the 'assigned_puzzle_ids' column of 'rush_runs' in the schema cache"}`,
);

describe('POST /api/puzzle-rush/start when the database schema is behind this build', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.listPuzzlePoolCandidates.mockResolvedValue([{ id: 'p1' }]);
    store.hasOfficialRushRunForDate.mockResolvedValue(false);
  });

  it('answers 503 with a stable code and tags the Sentry event, instead of an opaque 500', async () => {
    store.createRushRun.mockRejectedValue(missingColumn);
    const res = fakeRes();
    await startHandler()({ headers: {} }, res);
    expect(res.statusCode).toBe(503);
    expect(res.body).toMatchObject({ code: 'rush_schema_unavailable' });
    expect(JSON.stringify(res.body)).not.toContain('assigned_puzzle_ids');
    expect(captured.captureException).toHaveBeenCalledWith(
      missingColumn,
      expect.objectContaining({ tags: expect.objectContaining({ rush_schema_mismatch: 'true', rush_route: 'puzzle-rush/start' }) }),
    );
  });

  it('keeps an ordinary database failure as the existing 500', async () => {
    store.createRushRun.mockRejectedValue(new Error('Supabase request failed: 500 boom'));
    const res = fakeRes();
    await startHandler()({ headers: {} }, res);
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toHaveProperty('code');
    expect(captured.captureException).toHaveBeenCalledWith(expect.any(Error), { extra: { route: 'puzzle-rush/start' } });
  });
});

describe('POST /api/puzzle-rush/start pool failures', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.hasOfficialRushRunForDate.mockResolvedValue(false);
  });

  it('guest play off: a guest token is refused before anything is read or created', async () => {
    isGuest.mockResolvedValueOnce(true);
    const res = fakeRes();
    await startHandler()({ headers: {} }, res);
    expect(res.statusCode).toBe(403);
    expect(res.body).toMatchObject({ code: 'guest_play_off' });
    expect(store.listPuzzlePoolCandidates).not.toHaveBeenCalled();
    expect(store.createRushRun).not.toHaveBeenCalled();
  });

  it('a genuinely empty pool keeps the existing 409', async () => {
    store.listPuzzlePoolCandidates.mockResolvedValue([]);
    const res = fakeRes();
    await startHandler()({ headers: {} }, res);
    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual({ error: 'Puzzle Rush pool is empty.' });
    expect(captured.captureException).not.toHaveBeenCalled();
  });

  it('a failed pool query is a 500, reported to Sentry, and leaks no database details in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    try {
      const failure = new Error('Supabase request failed: 401 {"message":"permission denied for table puzzle_pool"}');
      store.listPuzzlePoolCandidates.mockRejectedValue(failure);
      const res = fakeRes();
      await startHandler()({ headers: {} }, res);
      expect(res.statusCode).toBe(500);
      expect(res.body).toEqual({ error: 'Failed to start Puzzle Rush run.' });
      expect(JSON.stringify(res.body)).not.toMatch(/permission|puzzle_pool|Supabase/i);
      expect(captured.captureException).toHaveBeenCalledWith(failure, { extra: { route: 'puzzle-rush/start' } });
      expect(store.createRushRun).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('a pool query failing on a missing schema is the 503 diagnostic, not the empty-pool 409', async () => {
    store.listPuzzlePoolCandidates.mockRejectedValue(
      new Error('Supabase request failed: 404 {"code":"PGRST205","message":"Could not find the table \'public.puzzle_pool\'"}'),
    );
    const res = fakeRes();
    await startHandler()({ headers: {} }, res);
    expect(res.statusCode).toBe(503);
    expect(res.body).toMatchObject({ code: 'rush_schema_unavailable' });
  });
});

