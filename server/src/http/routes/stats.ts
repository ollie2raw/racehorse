import type { Application, Request } from 'express';
import type { Server } from 'socket.io';
import { setPrivateShortCache, setPublicShortCache } from './cacheControl';
import { recordMatchBody } from '../requestSchemas';
import { validateBody } from '../validation';
import type { HomeDailyCompletionMap, HomeDailySummaryPayload } from '../../homeDailySummary';
import type { recordUserMatch as RecordUserMatchFn } from '../../stats/recordUserMatch';
import { sendServerError } from '../errors';
import { isGuestRequest } from '../../platform/auth/supabaseAuth';

export type StatsRouteDeps = {
  io: Server;
  getRoomRuntimeStats: () => { roomCount: number; gamesInProgress: number };
  ROOM_CLEANUP_GRACE_MS: number;
  getPacificDateKey: (date?: Date) => string;
  getAuthenticatedUserId: (req: Request) => Promise<string | null>;
  buildHomeDailySummary: (
    todayDateKey: string,
    completionMap: HomeDailyCompletionMap,
    now?: Date,
  ) => HomeDailySummaryPayload;
  createHomeDailyCompletionMap: (
    fritzDates: string[],
    puzzleDates: string[],
    streakEligibleFritzDates?: string[],
  ) => HomeDailyCompletionMap;
  listDailyFritzHomeDatesForUser: (
    userId: string,
    today?: string,
  ) => Promise<{ played: string[]; streakEligible: string[] }>;
  listCompletedDailyPuzzleLadderDatesForUser: (userId: string) => Promise<string[]>;
  listCompletedLegacyDailyPuzzleDatesForUser: (userId: string) => Promise<string[]>;
  listCompletedPuzzleRushDatesForUser: (
    userId: string,
    opts?: { extraDays?: () => Promise<Iterable<string>>; today?: string; onTodayOfficialScore?: (score: number) => void },
  ) => Promise<string[]>;
  recordUserMatch: typeof RecordUserMatchFn;
};

export function registerStatsRoutes(app: Application, deps: StatsRouteDeps): void {
  const {
    io,
    getRoomRuntimeStats,
    ROOM_CLEANUP_GRACE_MS,
    getPacificDateKey,
    getAuthenticatedUserId,
    buildHomeDailySummary,
    createHomeDailyCompletionMap,
    listDailyFritzHomeDatesForUser,
    listCompletedDailyPuzzleLadderDatesForUser,
    listCompletedLegacyDailyPuzzleDatesForUser,
    listCompletedPuzzleRushDatesForUser,
    recordUserMatch,
  } = deps;

  app.get('/api/mp-stats', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const { roomCount, gamesInProgress } = getRoomRuntimeStats();
    res.json({
      ok: true,
      pid: process.pid,
      roomCount,
      gamesInProgress,
      connectedSockets: io.sockets.sockets.size,
      roomCleanupGraceMs: ROOM_CLEANUP_GRACE_MS,
    });
  });

  app.get('/api/home/daily-summary', async (req, res) => {
    const today = getPacificDateKey();
    try {
      const authenticatedUserId = await getAuthenticatedUserId(req);

      if (!authenticatedUserId) {
        // Credentials that do not verify are not "signed out": an empty summary here would read as a real streak of 0. Refuse, as
        // Daily Fritz /today does, so the client refreshes its session and retries.
        if (req.headers.authorization) {
          res.status(401).json({ error: 'Unauthorized' });
          return;
        }
        setPublicShortCache(res, 30, 120);
        // Without this a browser may answer the request made right after sign-in with this cached empty summary.
        res.vary('Authorization');
        res.json({
          ok: true,
          ...buildHomeDailySummary(today, {}, new Date()),
        });
        return;
      }

      const fritzP = listDailyFritzHomeDatesForUser(authenticatedUserId, today);
      const ladderP = listCompletedDailyPuzzleLadderDatesForUser(authenticatedUserId);
      const legacyP = listCompletedLegacyDailyPuzzleDatesForUser(authenticatedUserId);
      // Rush pages only as deep as the union of ALL streak sources needs, so a
      // Fritz/ladder day bridging a Rush gap is never missed. The other sources
      // load in parallel and are awaited only if Rush needs a second page.
      let puzzleScoreToday: number | null = null;
      const rushP = listCompletedPuzzleRushDatesForUser(authenticatedUserId, {
        today,
        onTodayOfficialScore: (score) => { puzzleScoreToday = score; },
        extraDays: async () => {
          const [f, l, g] = await Promise.all([fritzP, ladderP, legacyP]);
          return [...f.streakEligible, ...l, ...g];
        },
      });
      const [fritzHome, ladderPuzzleDates, legacyPuzzleDates, rushDates] = await Promise.all([
        fritzP,
        ladderP,
        legacyP,
        rushP,
      ]);

      // Three sources unioned: frozen ladder history, frozen pre-ladder
      // history, and Rush going forward. Purely additive — a streak in flight
      // when Rush shipped continues across the boundary without a gap.
      const puzzleDates = Array.from(
        new Set([...ladderPuzzleDates, ...legacyPuzzleDates, ...rushDates]),
      );
      const completionMap = createHomeDailyCompletionMap(
        fritzHome.played,
        puzzleDates,
        fritzHome.streakEligible,
      );

      // Completion history changes at most once per finished run, so a repeat
      // home visit inside the window shouldn't re-run four Supabase reads.
      setPrivateShortCache(res, 60);
      res.json({
        ok: true,
        ...buildHomeDailySummary(today, completionMap, new Date()),
        puzzleScoreToday,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to load homepage daily summary.';
      const timedOut = error instanceof Error && /timed out|aborted/i.test(message);
      if (timedOut) {
        console.warn('[home:daily-summary] upstream timeout; returning anonymous fallback', { message });
        res.json({
          ok: true,
          warning: 'completion_history_unavailable',
          ...buildHomeDailySummary(today, {}, new Date()),
        });
        return;
      }
      sendServerError(res, error, 'Failed to load homepage daily summary.');
    }
  });

  app.post('/api/stats/record-match', validateBody('stats/record-match', recordMatchBody), async (req, res) => {
    try {
      const authenticatedUserId = await getAuthenticatedUserId(req);
      if (!authenticatedUserId) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      if (await isGuestRequest(req)) {
        res.status(403).json({ error: 'account_required' });
        return;
      }

      const result = await recordUserMatch({
        authenticatedUserId,
        mode: req.body?.mode,
        opponentType: req.body?.opponentType,
        winnerUserId: req.body?.winnerUserId ?? null,
        loserUserId: req.body?.loserUserId ?? null,
        winnerScore: req.body?.winnerScore ?? null,
        loserScore: req.body?.loserScore ?? null,
        moveCount: req.body?.moveCount ?? null,
        roomCode: req.body?.roomCode ?? null,
        metadata: req.body?.metadata ?? null,
      });

      if (!result.ok) {
        res.status(result.status ?? 500).json({ error: result.error });
        return;
      }

      res.json({ ok: true, replayed: result.replayed ?? false });
    } catch (error) {
      sendServerError(res, error, 'Failed to record match.');
    }
  });
}