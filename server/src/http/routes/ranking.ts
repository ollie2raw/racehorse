import { authorizeAdmin } from '../../platform/auth/adminGuard';
import { withRatingCompletion, isRatingCutoverQuiescedError } from '../../ranking/ratingCutoverGate';
import type { Application, Request } from 'express';
import { setPublicShortCache } from './cacheControl';
import type { ProfileRow } from '../../supabaseTypes';
import { sendServerError } from '../errors';
import { competitiveMatchFilter } from '../../stats/matchTrust';

export type RankingRouteDeps = {
  supabaseFetch: <T>(path: string, init?: RequestInit) => Promise<T>;
  getAuthenticatedUserId: (req: Request) => Promise<string | null>;
  isAdminSecret: (value: unknown) => boolean;
  getLeaderboard: (limit: number) => Promise<unknown[]>;
  processRatingPeriod: (userId: string) => Promise<unknown>;
  computeOnlineCurrentWinStreak: (
    userId: string,
    matchRows: Array<{
      winner_user_id: string | null;
      loser_user_id: string | null;
      mode: string;
      created_at: string;
    }>,
  ) => number;
  isFritzId: (id: string) => boolean;
  DEFAULT_RATING: number;
  DEFAULT_RD: number;
};

// Ranked profiles exist only for registered accounts, whose ids are Supabase
// auth uuids. Guest seats carry a client-minted `guest_<…>` id and Fritz/bot
// seats their own ids; none of those have a profile row, and passing them to a
// uuid column makes PostgREST error (which used to surface as a 500).
const PROFILE_USER_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isProfileUserId(value: string): boolean {
  return PROFILE_USER_ID_PATTERN.test(value);
}

/** How long one read of the ranked ordering is reused (RANKING_PROFILE_RANK_CACHE, default on; exactly "false" reads every time). */
const RANK_CACHE_MS = 30_000;
/** The most recent matches read to work out a win streak. */
const STREAK_MATCH_WINDOW = 500;

export function registerRankingRoutes(app: Application, deps: RankingRouteDeps): void {
  const {
    supabaseFetch,
    getAuthenticatedUserId,
    isAdminSecret,
    getLeaderboard,
    processRatingPeriod,
    computeOnlineCurrentWinStreak,
    isFritzId,
    DEFAULT_RATING,
    DEFAULT_RD,
  } = deps;

  let rankedIds: { at: number; ids: string[] } | null = null;
  let rankedIdsInFlight: Promise<string[]> | null = null;
  const readRankedIds = async (): Promise<string[]> => {
    const cacheOn = process.env.RANKING_PROFILE_RANK_CACHE !== 'false';
    if (cacheOn && rankedIds && Date.now() - rankedIds.at < RANK_CACHE_MS) return rankedIds.ids;
    const load = async () => {
      const rows = await supabaseFetch<Array<{ id: string }>>(
        `/rest/v1/profiles?provisional=eq.false&order=glicko_rating.desc&select=id`,
      );
      const ids = (rows ?? []).map((row) => row.id);
      if (cacheOn) rankedIds = { at: Date.now(), ids };
      return ids;
    };
    if (!cacheOn) return load();
    rankedIdsInFlight ??= load().finally(() => { rankedIdsInFlight = null; });
    return rankedIdsInFlight;
  };

  app.get('/api/ranking/profile/:userId', async (req, res) => {
    const userId = typeof req.params.userId === 'string' ? req.params.userId.trim() : '';
    if (!userId) {
      res.status(400).json({ error: 'userId is required.' });
      return;
    }
    if (!isProfileUserId(userId)) {
      res.status(400).json({ error: 'userId must be a registered player id.' });
      return;
    }

    try {
      const profileData = await supabaseFetch<ProfileRow[]>(`/rest/v1/profiles?id=eq.${userId}`);
      const profile = profileData?.[0];
      if (!profile) {
        res.status(404).json({ error: 'Profile not found' });
        return;
      }

      const rankIndex = (await readRankedIds()).indexOf(userId);

      const enc = encodeURIComponent(userId);
      const matchRows = await supabaseFetch<
        Array<{ winner_user_id: string | null; loser_user_id: string | null; mode: string; created_at: string }>
      >(
        `/rest/v1/matches?or=(winner_user_id.eq.${enc},loser_user_id.eq.${enc})` +
          `&select=winner_user_id,loser_user_id,mode,created_at&order=created_at.desc&limit=${STREAK_MATCH_WINDOW}` +
          competitiveMatchFilter(),
      );
      // Newest first off the wire; the streak counts from the oldest of the window.
      const currentWinStreak = computeOnlineCurrentWinStreak(userId, [...(matchRows ?? [])].reverse());

      res.json({
        ok: true,
        glicko_rating: profile.glicko_rating,
        glicko_rd: profile.glicko_rd,
        provisional: profile.provisional,
        ranked_games_played: profile.ranked_games_played,
        peak_rating: profile.peak_rating,
        rank: rankIndex >= 0 ? rankIndex + 1 : null,
        currentWinStreak,
      });
    } catch (error) {
      sendServerError(res, error, 'Failed to load ranking profile.');
    }
  });

  app.get('/api/ranking/leaderboard', async (req, res) => {
    const limit = Number(req.query.limit) || 50;
    try {
      const leaderboard = await getLeaderboard(limit);
      setPublicShortCache(res, 60, 300);
      res.json({ ok: true, leaderboard });
    } catch {
      res.json({ ok: false, leaderboard: [], leaderboard_load_failed: true });
    }
  });

  app.get('/api/ranking/history/:userId', async (req, res) => {
    const userId = typeof req.params.userId === 'string' ? req.params.userId.trim() : '';
    if (!userId) {
      res.status(400).json({ error: 'userId is required.' });
      return;
    }
    if (!isProfileUserId(userId)) {
      res.status(400).json({ error: 'userId must be a registered player id.' });
      return;
    }

    try {
      const authenticatedUserId = await getAuthenticatedUserId(req);
      if (!authenticatedUserId) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      // Full per-game history (opponent ids, scores, rating deltas) is the caller's own durable record.
      if (authenticatedUserId !== userId) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
      const profileData = await supabaseFetch<ProfileRow[]>(`/rest/v1/profiles?id=eq.${userId}&limit=1`);
      const profile = profileData?.[0];
      if (!profile) {
        res.status(404).json({ error: 'Profile not found' });
        return;
      }

      const games = await supabaseFetch<any[]>(
        `/rest/v1/ranked_games?player_id=eq.${userId}` +
          `&rating_after=not.is.null&select=played_at,rating_after,rd_after,delta,opponent_id,player_score,opponent_score` +
          `&order=played_at.asc,id.asc`,
      );

      res.json({
        ok: true,
        games: games.map((game) => ({
          played_at: game.played_at,
          rating_after: Number(game.rating_after ?? 0),
          rd_after: Number(game.rd_after ?? 350),
          delta: Number(game.delta ?? 0),
          opponent_id: String(game.opponent_id ?? ''),
          player_score: Number(game.player_score ?? 0),
          opponent_score: Number(game.opponent_score ?? 0),
          is_fritz: isFritzId(game.opponent_id),
        })),
        currentRating: Number(profile.glicko_rating ?? DEFAULT_RATING),
        peakRating: Number(profile.peak_rating ?? profile.glicko_rating ?? DEFAULT_RATING),
        provisional: Boolean(profile.provisional),
        rd: Number(profile.glicko_rd ?? DEFAULT_RD),
      });
    } catch (error) {
      sendServerError(res, error, 'Failed to load rating history.');
    }
  });

  app.post('/api/ranking/process/:userId', async (req, res) => {
    const userId = typeof req.params.userId === 'string' ? req.params.userId.trim() : '';
    // AU-6 (HARDENING_PLAN §6.3 / §13.1.6): header-only, matching the
    // already-hardened daily-fritz admin routes.
    if (!authorizeAdmin(req, res, { action: 'ranking.process', target: userId, sensitiveTarget: true, destructive: true, isAdminSecretFn: isAdminSecret })) return;

    if (!userId) {
      res.status(400).json({ error: 'userId is required.' });
      return;
    }

    try {
      const result = await withRatingCompletion('ranking_admin_process', () => processRatingPeriod(userId));
      res.json({ ok: true, result });
    } catch (error) {
      if (isRatingCutoverQuiescedError(error)) {
        res.setHeader('Retry-After', '2');
        res.status(503).json({ error: 'rating_cutover_quiesced' });
        return;
      }
      sendServerError(res, error, 'Failed to process rating period.');
    }
  });
}