import { apiGetOrThrow, apiPostOrThrow } from '../api/client';
import type { PlacementPosition, Tile } from '../types';

function throwGhostError(error: string): never {
  if (
    error === 'Network error' ||
    error.toLowerCase().includes('failed to fetch') ||
    error === 'Invalid response format'
  ) {
    // The "start the server" hint is for local development only; players
    // (and the production bundle) never see a localhost address.
    throw new Error(
      import.meta.env.DEV
        ? 'Ghost backend is unavailable. Start the server on http://localhost:3001.'
        : 'Ghost Mode is unavailable right now. Check your connection and try again.',
    );
  }
  throw new Error(error);
}

const throwingGet = <T>(path: string) => apiGetOrThrow<T>(path, { onError: throwGhostError });
const throwingPost = <T>(path: string, body: unknown) =>
  apiPostOrThrow<T>(path, body, { onError: throwGhostError });

export type GhostMoveLogEntry = {
  turn: number;
  hand_number?: number;
  actor?: 'you' | 'ghost';
  board_state: string;
  tile_played: string | null;
  branch: string | null;
  hand_before: string[];
  score_delta: number;
  forced_draw?: boolean;
  /** Tile drawn on branch `draw`; used to reconstruct hand continuity server-side. */
  drawn_tile?: string | null;
};

export type GhostCompositeCandidate = {
  tilePlayed: string;
  branch: string | null;
  count: number;
  bestScoreDelta: number;
};

export type GhostCompositeState = {
  key: string;
  turn: number;
  boardState: string;
  recommendedMove: GhostCompositeCandidate;
  candidates: GhostCompositeCandidate[];
};

export type GhostGameStyleSnapshot = {
  gameId: string;
  playedAt: string;
  scoringBias: number;
  doublePriority: number;
  branchingFrequency: number;
  spinnerControl: number;
  avgTurnPoints: number;
  drawPriority: number;
  pointSuppression: number;
  handSize: number;
  attackSetup: number;
  consistency: number;
};

export type GhostCompositeLog = {
  generatedAt: string;
  sourceGameIds: string[];
  states: GhostCompositeState[];
  recentGameStyles: GhostGameStyleSnapshot[];
};

export type GhostStyleProfile = {
  scoringBias: number;
  doublePriority: number;
  branchingFrequency: number;
  spinnerControl: number;
  avgTurnPoints: number;
  drawPriority: number;
  pointSuppression: number;
  handSize: number;
  attackSetup: number;
  consistency: number;
  confidence: number;
};

export type GhostProfileSummary = {
  ghostRating: number;
  gamesPlayed: number;
  avgScore: number | null;
  recentScores: number[];
  paddingGames: number;
  compositeLog: GhostCompositeLog | null;
  styleProfile: GhostStyleProfile | null;
};

export type GhostCompletionResult = {
  newRating: number;
  ratingDelta: number;
  glickoRating: number | null;
  glickoDelta: number | null;
  playerScore: number;
  ghostScore: number;
  playerWon: boolean;
  compositeLog: GhostCompositeLog;
  styleProfile: GhostStyleProfile | null;
};

export type GhostResolvedMove = {
  tile: Tile;
  position: PlacementPosition;
  source: 'composite' | 'random-padding' | 'style-weighted' | 'best-score';
};

export type GhostProfileSummaryByUsername = {
  userId: string;
  username: string;
  summary: GhostProfileSummary;
};

export async function fetchGhostProfileSummary(userId: string): Promise<GhostProfileSummary> {
  const response = await throwingGet<{ ok: true; summary: GhostProfileSummary }>(
    `/api/ghost/profile/${encodeURIComponent(userId)}`,
  );
  return response.summary;
}

/** The caller's own progress toward unlocking their ghost. `sources.daily` is null while the server does not count Daily Fritz. */
export type GhostUnlockProgress = {
  counted: number;
  threshold: number;
  dailyCounted: boolean;
  sources: { ranked: number; daily: number | null };
  /** Present only while the server runs the Daily unlock: true also when a grandfathered marker is set. */
  unlocked?: boolean;
};

export async function fetchGhostUnlockProgress(): Promise<GhostUnlockProgress> {
  return throwingGet<GhostUnlockProgress>('/api/ghost/unlock-progress');
}

export async function fetchGhostProfileSummaryByUsername(
  username: string,
): Promise<GhostProfileSummaryByUsername> {
  const response = await throwingGet<{ ok: true } & GhostProfileSummaryByUsername>(
    `/api/ghost/profile-by-username/${encodeURIComponent(username.replace(/^@/, '').trim())}`,
  );
  return {
    userId: response.userId,
    username: response.username,
    summary: response.summary,
  };
}

export async function startGhostMatchSession(params: {
  userId: string;
  localMatchId: string;
  opponentUserId?: string | null;
}): Promise<{ matchId: string }> {
  const response = await throwingPost<{ ok: true; matchId: string }>('/api/ghost/start', params);
  return { matchId: response.matchId };
}

export async function completeGhostGame(params: {
  matchId: string;
  userId: string;
  opponentUserId?: string | null;
  localMatchId?: string | null;
  finalScore: number;
  opponentScore: number;
  moveLog: GhostMoveLogEntry[];
  playerMoveLog?: GhostMoveLogEntry[];
  accessToken?: string | null;
}): Promise<GhostCompletionResult> {
  const { accessToken: _accessToken, ...bodyParams } = params;
  const response = await throwingPost<{ ok: true; result: GhostCompletionResult }>(
    '/api/ghost/complete',
    bodyParams,
  );
  return response.result;
}
