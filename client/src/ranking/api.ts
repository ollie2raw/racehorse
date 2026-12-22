import { apiGet } from '../api/client';
import { resolveDisplayRating } from './displayRating';
import { supabase } from '../lib/supabase';
import { readE2eDevAuth } from '../auth/e2eDevAuth';

export type RatingHistoryGame = {
  played_at: string;
  rating_after: number;
  rd_after: number;
  delta: number;
  opponent_id: string;
  player_score: number;
  opponent_score: number;
  is_fritz: boolean;
};

export type RatingHistoryResponse = {
  games: RatingHistoryGame[];
  currentRating: number;
  peakRating: number;
  provisional: boolean;
  rd: number;
};

export type LeaderboardEntry = {
  userId: string;
  username: string | null;
  glicko_rating: number;
  ranked_games_played: number;
};

export type LeaderboardResponse = {
  leaderboard: LeaderboardEntry[];
  leaderboard_load_failed?: boolean;
};

export async function fetchRankingLeaderboard(
  limit = 50,
): Promise<{ data: LeaderboardResponse | null; error: string | null }> {
  // Public board: no sign-in needed, so no auth header. The shared client adds the timeout and the one error shape.
  const result = await apiGet<LeaderboardResponse & { ok: boolean }>(
    `/api/ranking/leaderboard?limit=${limit}`,
    { auth: false },
  );
  const body = result.data;
  if (result.error || !body) {
    return { data: null, error: 'Failed to load leaderboard.' };
  }
  if (body.leaderboard_load_failed) {
    return { data: { leaderboard: [], leaderboard_load_failed: true }, error: null };
  }
  return {
    data: { leaderboard: Array.isArray(body.leaderboard) ? body.leaderboard : [] },
    error: null,
  };
}

export async function fetchRatingHistory(
  userId: string,
): Promise<{ data: RatingHistoryResponse | null; error: string | null }> {
  if (!supabase && readE2eDevAuth()?.user.id !== userId) {
    return { data: null, error: 'Supabase not configured.' };
  }

  const result = await apiGet<RatingHistoryResponse & { error?: string }>(
    `/api/ranking/history/${encodeURIComponent(userId)}`,
  );
  if (result.error) {
    return { data: null, error: result.error };
  }
  const body = result.data;
  if (!body) {
    return { data: null, error: 'Failed to fetch rating history.' };
  }

  const games = Array.isArray(body.games) ? body.games : [];
  const shown = resolveDisplayRating({
    rating: Number(body.currentRating ?? 800),
    peak: Number(body.peakRating ?? body.currentRating ?? 800),
    games: games.length,
    provisional: Boolean(body.provisional),
  });
  return {
    data: {
      games,
      currentRating: shown.rating ?? 800,
      peakRating: shown.peak ?? 800,
      provisional: Boolean(shown.provisional),
      rd: Number(body.rd ?? 200),
    },
    error: null,
  };
}
