/**
 * GET /api/home/daily-summary carries today's Puzzle Rush score for a signed-in player: the completed OFFICIAL run, the same one the hub and the
 * daily board treat as the day's result. It rides on the Rush read the summary already makes; anyone else gets no number.
 */
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../supabaseUtils', () => ({ supabaseFetch: vi.fn() }));

import { supabaseFetch } from '../../supabaseUtils';
import { buildHomeDailySummary, createHomeDailyCompletionMap } from '../../homeDailySummary';
import { listCompletedPuzzleRushDatesForUser } from '../stores/homeCompletionDates';
import { registerStatsRoutes, type StatsRouteDeps } from './stats';

const TODAY = '2099-06-03';
const YESTERDAY = '2099-06-02';

type Run = { run_date: string; status: string; is_official: boolean; guest_origin: boolean; total_score: number };
const run = (over: Partial<Run> = {}): Run => ({ run_date: TODAY, status: 'completed', is_official: true, guest_origin: false, total_score: 1840, ...over });

let runs: Run[] = [];
let failFritz: Error | null = null;
let server: Server;
let url = '';

/** Honours the filters and the select list of the real store query, so an unselected column is really absent. */
function rushRows(path: string) {
  const query = new URLSearchParams(path.split('?')[1]);
  const columns = query.get('select')!.split(',') as Array<keyof Run>;
  return runs
    .filter((row) => (query.get('status') ? `eq.${row.status}` === query.get('status') : true))
    .filter((row) => (query.get('guest_origin') ? `eq.${row.guest_origin}` === query.get('guest_origin') : true))
    .sort((a, b) => b.run_date.localeCompare(a.run_date))
    .map((row) => Object.fromEntries(columns.map((column) => [column, row[column]])));
}

beforeAll(async () => {
  const app = express();
  registerStatsRoutes(app, {
    io: {}, getRoomRuntimeStats: () => ({ roomCount: 0, gamesInProgress: 0 }), ROOM_CLEANUP_GRACE_MS: 0, getPacificDateKey: () => TODAY,
    getAuthenticatedUserId: async (req: express.Request) => (req.headers.authorization === 'Bearer good' ? 'player' : null),
    buildHomeDailySummary, createHomeDailyCompletionMap,
    listDailyFritzHomeDatesForUser: async () => {
      if (failFritz) throw failFritz;
      return { played: [], streakEligible: [] };
    },
    listCompletedDailyPuzzleLadderDatesForUser: async () => [],
    listCompletedLegacyDailyPuzzleDatesForUser: async () => [],
    listCompletedPuzzleRushDatesForUser,
  } as unknown as StatsRouteDeps);
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/home/daily-summary`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

beforeEach(() => {
  runs = [];
  failFritz = null;
  vi.mocked(supabaseFetch).mockReset();
  vi.mocked(supabaseFetch).mockImplementation((async (path: string) => (path.includes('/rush_runs?') ? rushRows(path) : [])) as unknown as typeof supabaseFetch);
});

const summary = async (signedIn = true) => {
  const res = await fetch(url, signedIn ? { headers: { Authorization: 'Bearer good' } } : undefined);
  return { res, body: await res.json() as Record<string, unknown> };
};

describe("today's Puzzle Rush score on the Home summary", () => {
  it('is the official run, not a better later run, from the one Rush read the summary already makes', async () => {
    runs = [run({ is_official: false, total_score: 9000 }), run(), run({ run_date: YESTERDAY, total_score: 77 })];
    const { res, body } = await summary();
    expect(body.puzzleScoreToday).toBe(1840);
    expect(vi.mocked(supabaseFetch).mock.calls.filter(([path]) => String(path).includes('/rush_runs?'))).toHaveLength(1);
    expect(res.headers.get('cache-control')).toMatch(/private.*max-age=60/);
  });

  it('keeps a real score of zero', async () => {
    runs = [run({ total_score: 0 })];
    expect((await summary()).body.puzzleScoreToday).toBe(0);
  });

  it.each([
    ['only yesterday has an official run', [run({ run_date: YESTERDAY })]],
    ['today\'s official run was invalidated and a later run finished', [run({ status: 'invalidated' }), run({ is_official: false })]],
    ['today\'s run was played as a guest', [run({ guest_origin: true })]],
    ['today\'s official run is still open', [run({ status: 'in_progress' })]],
    ['nothing was played', []],
  ])('is null when %s', async (_label, rows) => {
    runs = rows;
    expect((await summary()).body.puzzleScoreToday).toBeNull();
  });

  it('is absent for a signed-out visitor', async () => {
    runs = [run()];
    expect((await summary(false)).body).not.toHaveProperty('puzzleScoreToday');
  });

  it('is absent from the timeout fallback', async () => {
    runs = [run()];
    failFritz = new Error('upstream request timed out');
    const { body } = await summary();
    expect(body.warning).toBe('completion_history_unavailable');
    expect(body).not.toHaveProperty('puzzleScoreToday');
  });
});
