import type { Router } from 'express';
import { FRITZ_ELITE_ID, FRITZ_ROOKIE_ID, FRITZ_STANDARD_ID, FRITZ_MASTER_ID, FRITZ_GRANDMASTER_ID } from '../ranking/glicko2';
import { supabaseFetch } from '../supabaseUtils';
import { dedupeMatchRows } from '../stats/dedupeMatchRows';
import { competitiveMatchFilter } from '../stats/matchTrust';
import { requireAuth } from './socialAuth';
import { getPresence } from './presenceRegistry';
import { getPacificDateKey } from '../shared/pacificDate';
import {
  listPuzzleRushDayResultsForUser,
  listLegacyDailyPuzzleDayResultsForUser,
} from '../http/stores/puzzleStatsStore';
import { buildPuzzleStatsSummary } from '../puzzleRush/puzzleStatsSummary';
import { sendServerError } from '../http/errors';
import { exactIlikeValue } from './likePattern';

export function registerSocialProfileRoutes(socialRouter: Router): void {
  socialRouter.get('/:username', async (req, res) => {
    const requestorId = await requireAuth(req, res);
    if (!requestorId) return;
    const username = typeof req.params.username === 'string'
      ? req.params.username.trim().replace(/^@/, '')
      : '';
    if (!username) { res.status(400).json({ error: 'username is required.' }); return; }
    const usernameFilter = exactIlikeValue(username);
    if (usernameFilter === null) { res.status(404).json({ error: 'Player not found.' }); return; }
    try {
      const profileRows = await supabaseFetch<Array<{
        id: string; username: string; glicko_rating: number; peak_rating: number;
        provisional: boolean; ranked_games_played: number;
      }>>(
        `/rest/v1/profiles?username=ilike.${encodeURIComponent(usernameFilter)}` +
        `&limit=1&select=id,username,glicko_rating,peak_rating,provisional,ranked_games_played`,
      );
      const profile = profileRows?.[0];
      if (!profile) { res.status(404).json({ error: 'Player not found.' }); return; }
      const targetId = profile.id;
      const enc = encodeURIComponent(targetId);

      const allRanked = await supabaseFetch<Array<{ id: string }>>(
        `/rest/v1/profiles?provisional=eq.false&order=glicko_rating.desc&select=id`,
      );
      const rankIndex = allRanked.findIndex((p) => p.id === targetId);
      const globalRank = rankIndex >= 0 ? rankIndex + 1 : null;

      const matchRows = dedupeMatchRows(
        await supabaseFetch<Array<{
          winner_user_id: string | null; loser_user_id: string | null; created_at: string;
          winner_score: number | null; loser_score: number | null; room_code: string | null;
        }>>(
          `/rest/v1/matches?or=(winner_user_id.eq.${enc},loser_user_id.eq.${enc})` +
          `&mode=eq.online&select=winner_user_id,loser_user_id,winner_score,loser_score,room_code,created_at${competitiveMatchFilter()}`,
        ),
      );
      const wins = matchRows.filter((m) => m.winner_user_id === targetId).length;
      const losses = matchRows.filter((m) => m.loser_user_id === targetId).length;
      const total = wins + losses;
      const winRate = total > 0 ? Math.round((wins / total) * 1000) / 10 : 0;

      const recentRows = dedupeMatchRows(
        await supabaseFetch<Array<{
          winner_user_id: string | null; loser_user_id: string | null;
          winner_score: number | null; loser_score: number | null;
          mode: string; created_at: string; room_code: string | null;
        }>>(
          `/rest/v1/matches?or=(winner_user_id.eq.${enc},loser_user_id.eq.${enc})` +
          `&order=created_at.desc&limit=20` +
          `&select=winner_user_id,loser_user_id,winner_score,loser_score,mode,created_at,room_code${competitiveMatchFilter()}`,
        ),
      ).slice(0, 10);
      const opponentIds = [...new Set(
        recentRows
          .map((m) => (m.winner_user_id === targetId ? m.loser_user_id : m.winner_user_id))
          .filter((id): id is string => Boolean(id)),
      )];
      const oppProfileMap = new Map<string, string>();
      if (opponentIds.length) {
        const oppFilter = opponentIds.map((id) => `id.eq.${encodeURIComponent(id)}`).join(',');
        const oppProfiles = await supabaseFetch<Array<{ id: string; username: string }>>(
          `/rest/v1/profiles?or=(${oppFilter})&select=id,username`,
        );
        for (const p of oppProfiles) oppProfileMap.set(p.id, p.username);
      }
      const recentMatches = recentRows.map((m) => {
        const won = m.winner_user_id === targetId;
        const opponentId = won ? m.loser_user_id : m.winner_user_id;
        return {
          opponent_username: opponentId ? (oppProfileMap.get(opponentId) ?? 'guest') : 'guest',
          result: won ? 'win' : 'loss',
          score: won ? m.winner_score : m.loser_score,
          opponent_score: won ? m.loser_score : m.winner_score,
          mode: m.mode,
          played_at: m.created_at,
        };
      });

      const h2hRows = matchRows.filter((m) => {
        const opp = m.winner_user_id === targetId ? m.loser_user_id : m.winner_user_id;
        return opp === requestorId;
      });
      const viewerH2hWins = h2hRows.filter((m) => m.winner_user_id === requestorId).length;
      const viewerH2hLosses = h2hRows.filter((m) => m.loser_user_id === requestorId).length;
      const h2h =
        viewerH2hWins + viewerH2hLosses > 0
          ? {
              viewer_wins: viewerH2hWins,
              viewer_losses: viewerH2hLosses,
              wins: viewerH2hWins,
              losses: viewerH2hLosses,
            }
          : null;

      const reqEnc = encodeURIComponent(requestorId);
      const friendRows = await supabaseFetch<Array<{ id: string; status: string }>>(
        `/rest/v1/friends` +
        `?or=(and(user_id.eq.${reqEnc},friend_user_id.eq.${enc}),and(user_id.eq.${enc},friend_user_id.eq.${reqEnc}))` +
        `&select=id,status&limit=1`,
      );
      const friendRow = (friendRows as Array<{ id: string; status: string }>)?.[0];
      const isFriend = friendRow?.status === 'accepted';
      const hasPendingRequest = friendRow?.status === 'pending';

      // Puzzle Rush *is* the Daily Puzzle since 2026-08-20. Read `rush_runs`
      // (current era) unioned with the frozen Ladder attempts, not the retired
      // `daily_puzzle_attempts` alone — which showed stale-but-plausible numbers
      // for anyone who has played Rush (FEATURE_COMPLETENESS_AUDIT.md P1-1).
      const [puzzleRushDays, puzzleLegacyDays] = await Promise.all([
        listPuzzleRushDayResultsForUser(targetId).catch(() => []),
        listLegacyDailyPuzzleDayResultsForUser(targetId).catch(() => []),
      ]);
      const puzzleSummary = buildPuzzleStatsSummary({
        todayDateKey: getPacificDateKey(),
        rushDays: puzzleRushDays,
        legacyDays: puzzleLegacyDays,
      });
      const puzzles_completed = puzzleSummary.completions;
      const best_puzzle_score = puzzleSummary.bestScoreEver;
      const best_streak = puzzleSummary.bestStreak;

      const fritzIds = [FRITZ_ELITE_ID, FRITZ_ROOKIE_ID, FRITZ_STANDARD_ID, FRITZ_MASTER_ID, FRITZ_GRANDMASTER_ID];
      const fritzRows = await supabaseFetch<Array<{ player_score: number; opponent_score: number }>>(
        `/rest/v1/ranked_games?player_id=eq.${enc}&rating_after=not.is.null` +
        `&opponent_id=in.(${fritzIds.join(',')})&select=player_score,opponent_score`,
      );
      const fritz_wins = fritzRows.filter((row) => row.player_score > row.opponent_score).length;
      const fritz_losses = fritzRows.filter((row) => row.player_score <= row.opponent_score).length;

      // In-memory lookup; no query, so nothing to await or guard against.
      const presence = getPresence(targetId);

      res.json({
        ok: true,
        userId: targetId,
        username: profile.username,
        glicko_rating: Number(profile.glicko_rating ?? 800),
        peak_rating: Number(profile.peak_rating ?? profile.glicko_rating ?? 800),
        provisional: Boolean(profile.provisional),
        ranked_games_played: Number(profile.ranked_games_played ?? 0),
        global_rank: globalRank,
        wins,
        losses,
        win_rate: winRate,
        puzzles_completed,
        best_puzzle_score,
        best_streak,
        fritz_wins,
        fritz_losses,
        is_self: targetId === requestorId,
        is_friend: isFriend,
        has_pending_request: hasPendingRequest,
        h2h,
        presence,
        recent_matches: recentMatches,
      });
    } catch (err) {
      sendServerError(res, err, 'Profile unavailable.');
    }
  });
}