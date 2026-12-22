import { childLogger } from '../logger';
import { supabaseFetch } from '../supabaseUtils';
import { FRITZ_ELITE_ID, isFritzId, getFritzConfig } from '../ranking/glicko2';
import { processRatingPeriod } from '../ranking/periodService';
import { trackDeferredRatingWork } from '../ranking/ratingCutoverGate';
import { insertRankedGameIdempotent } from '../ranking/insertRankedGameIdempotent';
import { getLegalMoves } from '../game/engine';
import { computePlayScore, getOpenEnds, simulatePlacement } from '../game/scoring';
import { parseBranchPosition } from '../game/types';
import type { BoardState, GameState, PlacementPosition, Tile, TileOrientation } from '../game/types';

const log = childLogger('ghost');

type GhostGameRow = {
  id: string;
  user_id: string;
  played_at: string;
  final_score: number;
  opponent_score: number;
  move_log: unknown;
  match_id: string | null;
};

type GhostProfileRow = {
  user_id: string;
  ghost_rating: number;
  last_updated: string | null;
  composite_log: GhostCompositeLog | null;
  style_profile: GhostStyleProfile | null;
  games_played: number;
};

type ProfileLookupRow = {
  id: string;
  username: string;
};

type RankingProfileRow = {
  id: string;
  glicko_rating: number;
  glicko_rd: number;
};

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
  /** Tile drawn on branch `draw`; used to reconstruct hand continuity in verifyPlayerMoveLog. */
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
  scoringBias: number; // 0.0 to 1.0 (0=control, 1=points)
  doublePriority: number; // 0.0 to 1.0
  branchingFrequency: number; // 0.0 to 1.0
  spinnerControl: number; // 0.0 to 1.0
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


function normalizeMoveLog(raw: unknown): GhostMoveLogEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry) => {
      const rec = entry as Record<string, unknown>;
      return {
        turn: Number(rec.turn ?? 0),
        hand_number:
          rec.hand_number == null || !Number.isFinite(Number(rec.hand_number))
            ? undefined
            : Number(rec.hand_number),
        actor: rec.actor === 'ghost' ? ('ghost' as const) : ('you' as const),
        board_state: String(rec.board_state ?? ''),
        tile_played: rec.tile_played == null ? null : String(rec.tile_played),
        branch: rec.branch == null ? null : String(rec.branch),
        hand_before: Array.isArray(rec.hand_before)
          ? rec.hand_before.map((item) => String(item))
          : [],
        score_delta: Number(rec.score_delta ?? 0),
        forced_draw: Boolean(rec.forced_draw),
        drawn_tile: rec.drawn_tile == null ? null : String(rec.drawn_tile),
      };
    })
    .filter((entry) => entry.turn > 0 && entry.board_state);
}

/**
 * The only part of a stored composite log that rebuilding ever reads.
 *
 * `buildCompositeLog` uses `previousLog` solely to reuse already-computed style
 * snapshots by game id; `states` is rebuilt from the games' move logs every
 * time. Typing the parameter this narrowly is what keeps the sub-field select
 * below honest — a future read of `previousLog.states` will not compile.
 */
export type CompositeStyleSource = Pick<GhostCompositeLog, 'recentGameStyles'>;

/** Projection of ghost_profiles carrying only what the summary path needs. */
type GhostProfileStyleRow = {
  user_id: string;
  ghost_rating: number;
  games_played: number;
  recentGameStyles: GhostGameStyleSnapshot[] | null;
  /** `composite_log->builderVersion`; absent on logs stored before E2. */
  compositeBuilderVersion?: number | null;
  /** `composite_log->sourceGameIds`: the games the stored log was built from. */
  compositeSourceGameIds?: string[] | null;
};

/**
 * Pulls the whole `composite_log` column — 2.6 MB on the heaviest live account.
 * Reserved for paths that hand the stored log back to the client or rebuild and
 * persist it. The summary path must use `fetchGhostProfileStyleSource`.
 */
async function fetchGhostProfile(userId: string): Promise<GhostProfileRow | null> {
  const rows = await supabaseFetch<GhostProfileRow[]>(
    `/rest/v1/ghost_profiles?select=user_id,ghost_rating,last_updated,composite_log,style_profile,games_played` +
      `&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
    { method: 'GET' },
  );
  return rows[0] ?? null;
}

async function fetchProfileByUsername(username: string): Promise<ProfileLookupRow | null> {
  const normalized = username.trim().replace(/^@/, '').toLowerCase();
  if (!normalized) return null;
  const rows = await supabaseFetch<ProfileLookupRow[]>(
    `/rest/v1/profiles?select=id,username&username=eq.${encodeURIComponent(normalized)}&limit=1`,
    { method: 'GET' },
  );
  return rows[0] ?? null;
}

async function upsertGhostProfile(row: {
  user_id: string;
  ghost_rating: number;
  last_updated?: string | null;
  composite_log?: GhostCompositeLog | null;
  style_profile?: GhostStyleProfile | null;
  games_played: number;
}): Promise<GhostProfileRow> {
  const rows = await supabaseFetch<GhostProfileRow[]>(
    `/rest/v1/ghost_profiles?on_conflict=user_id`,
    {
      method: 'POST',
      headers: {
        Prefer: 'return=representation,resolution=ignore-duplicates',
      },
      body: JSON.stringify([row]),
    },
  );
  // A concurrent completion may have created and rated this profile after the
  // caller's initial read. Never merge the default rating over that result.
  const profile = rows[0] ?? await fetchGhostProfile(row.user_id);
  if (!profile) throw new Error('Failed to upsert ghost profile.');
  return profile;
}

/** Typed RPC outcome: a second human account hit the legacy global `match_id` constraint (pre-contract). */
export const GHOST_DEFERRED_LEGACY_MATCH_UNIQUENESS = 'deferred_legacy_match_uniqueness' as const;

type GhostCommitOutcome =
  | { isNewGame: boolean; newRating: number; ratingDelta: number; status?: undefined }
  | { status: typeof GHOST_DEFERRED_LEGACY_MATCH_UNIQUENESS };

async function commitGhostRating(params: {
  userId: string;
  matchId: string;
  finalScore: number;
  opponentScore: number;
  trainingMoveLog: GhostMoveLogEntry[];
  mode: 'ghost' | 'fritz';
  opponentRating: number | null;
  applyRating: boolean;
}): Promise<GhostCommitOutcome> {
  return supabaseFetch<GhostCommitOutcome>(
    '/rest/v1/rpc/complete_ghost_rating_v2', {
    method: 'POST',
    body: JSON.stringify({
      p_user_id: params.userId,
      p_match_id: params.matchId,
      p_final_score: Math.round(params.finalScore),
      p_opponent_score: Math.round(params.opponentScore),
      p_move_log: params.trainingMoveLog,
      p_mode: params.mode,
      p_opponent_rating: params.opponentRating,
      p_apply_rating: params.applyRating,
    }),
    },
  );
}

async function updateGhostStyle(
  userId: string,
  compositeLog: GhostCompositeLog,
  styleProfile: GhostStyleProfile | null,
): Promise<void> {
  await supabaseFetch(`/rest/v1/ghost_profiles?user_id=eq.${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    body: JSON.stringify({
      last_updated: new Date().toISOString(),
      composite_log: compositeLogForStorage(compositeLog),
      style_profile: styleProfile,
    }),
  });
}

/**
 * Postgres extracts the sub-field server-side, so the 2.59 MB of `states` never
 * crosses the wire. Measured on the heaviest live profile: 2,636,850 bytes for
 * the full column against 6,453 for this projection.
 */
const GHOST_PROFILE_STYLE_SELECT =
  'user_id,ghost_rating,games_played,recentGameStyles:composite_log->recentGameStyles,' +
  'compositeBuilderVersion:composite_log->builderVersion,compositeSourceGameIds:composite_log->sourceGameIds';

/**
 * Version of `buildCompositeLog` + `capCompositeLogStates` that wrote a stored
 * `composite_log`. **Bump it whenever either function's output changes**: the
 * summary serves a stored log only if it was written at this version from
 * exactly the player's latest games, and rebuilds otherwise (E2).
 */
export const GHOST_COMPOSITE_BUILDER_VERSION = 1;

/** The capped log as stored in ghost_profiles, stamped with the builder version. */
export function compositeLogForStorage(log: GhostCompositeLog): GhostCompositeLog & { builderVersion: number } {
  return { ...(capCompositeLogStates(log) as GhostCompositeLog), builderVersion: GHOST_COMPOSITE_BUILDER_VERSION };
}

/** Never send the storage stamp to clients: the response shape is unchanged. */
function withoutBuilderVersion(log: GhostCompositeLog & { builderVersion?: unknown }): GhostCompositeLog {
  const { builderVersion: _stamp, ...rest } = log;
  return rest;
}

async function fetchStoredCompositeLog(userId: string): Promise<GhostCompositeLog | null> {
  const rows = await supabaseFetch<Array<{ composite_log: (GhostCompositeLog & { builderVersion?: unknown }) | null }>>(
    `/rest/v1/ghost_profiles?select=composite_log&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
    { method: 'GET' },
  );
  const log = rows[0]?.composite_log;
  return log ? withoutBuilderVersion(log) : null;
}

type GhostGameScoreRow = Pick<GhostGameRow, 'id' | 'played_at' | 'final_score'>;

/** The latest games without their move logs: ids and scores only. */
async function fetchRecentGhostGameScores(userId: string, limit: number): Promise<GhostGameScoreRow[]> {
  return await supabaseFetch<GhostGameScoreRow[]>(
    `/rest/v1/ghost_games?select=id,played_at,final_score` +
      `&user_id=eq.${encodeURIComponent(userId)}` +
      `&order=played_at.desc&limit=${Math.max(1, Math.floor(limit))}`,
    { method: 'GET' },
  );
}

async function fetchGhostProfileStyleSource(
  userId: string,
): Promise<GhostProfileStyleRow | null> {
  const rows = await supabaseFetch<GhostProfileStyleRow[]>(
    `/rest/v1/ghost_profiles?select=${GHOST_PROFILE_STYLE_SELECT}` +
      `&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
    { method: 'GET' },
  );
  return rows[0] ?? null;
}

/**
 * The opponent profile on the completion path is read for exactly one field —
 * `ghost_rating`, to seed the rating calculation. Pulling the row's
 * `composite_log` alongside it moved up to 2.6 MB per completed match for a
 * single number.
 */
async function fetchGhostProfileRating(userId: string): Promise<{ ghost_rating: number } | null> {
  const rows = await supabaseFetch<Array<{ ghost_rating: number }>>(
    `/rest/v1/ghost_profiles?select=ghost_rating` +
      `&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
    { method: 'GET' },
  );
  return rows[0] ?? null;
}

async function ensureGhostProfileStyleSource(userId: string): Promise<GhostProfileStyleRow> {
  const existing = await fetchGhostProfileStyleSource(userId);
  if (existing) return existing;
  const created = await upsertGhostProfile({
    user_id: userId,
    ghost_rating: 800,
    last_updated: null,
    composite_log: null,
    style_profile: null,
    games_played: 0,
  });
  return {
    user_id: created.user_id,
    ghost_rating: created.ghost_rating,
    games_played: created.games_played,
    recentGameStyles: created.composite_log?.recentGameStyles ?? null,
  };
}

async function ensureGhostProfile(userId: string): Promise<GhostProfileRow> {
  const existing = await fetchGhostProfile(userId);
  if (existing) return existing;
  return await upsertGhostProfile({
    user_id: userId,
    ghost_rating: 800,
    last_updated: null,
    composite_log: null,
    style_profile: null,
    games_played: 0,
  });
}

/**
 * How many recent games the composite log is built from.
 *
 * `buildCompositeLog` slices to 20 for both `states` and `recentGameStyles`, so
 * fetching more than this pulls `move_log` blobs (median 86 KB each) that are
 * parsed, analysed and then discarded. At 30 that was ~860 KB of wasted
 * Supabase transfer on every profile fetch for an active account.
 */
export const GHOST_COMPOSITE_GAME_WINDOW = 20;

async function fetchRecentGhostGames(userId: string, limit = 5): Promise<GhostGameRow[]> {
  return await supabaseFetch<GhostGameRow[]>(
    `/rest/v1/ghost_games?select=id,user_id,played_at,final_score,opponent_score,move_log` +
      `&user_id=eq.${encodeURIComponent(userId)}` +
      `&order=played_at.desc&limit=${Math.max(1, Math.floor(limit))}`,
    { method: 'GET' },
  );
}

export function parseTileKey(value: string | null | undefined): Tile | null {
  if (!value) return null;
  const normalized = String(value).replace('-', '|');
  const [aRaw, bRaw] = normalized.split('|');
  const a = Number(aRaw);
  const b = Number(bRaw);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return { low: Math.min(a, b), high: Math.max(a, b) };
}

export function parseGhostBoardState(value: string): BoardState | null {
  if (!value || value === 'board:empty') return null;
  let raw: unknown;
  try {
    raw = JSON.parse(value);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const mainLineRaw = Array.isArray(rec.mainLine) ? rec.mainLine : [];
  const hubsRaw = Array.isArray(rec.hubs) ? rec.hubs : [];
  const parseOrientation = (
    orientation: unknown,
    fallback: TileOrientation,
  ): TileOrientation => {
    return orientation === 'horizontal-normal' ||
      orientation === 'horizontal-flipped' ||
      orientation === 'vertical-normal' ||
      orientation === 'vertical-flipped'
      ? orientation
      : fallback;
  };

  const parseLaneType = (value: unknown): 'mainline' | 'branch' | undefined => {
    return value === 'mainline' || value === 'branch' ? value : undefined;
  };

  return {
    mainLine: mainLineRaw
      .map((placed) => {
        if (!placed || typeof placed !== 'object') return null;
        const placedRec = placed as Record<string, unknown>;
        const tile = Array.isArray(placedRec.tile)
          ? parseTileKey(`${placedRec.tile[0]}|${placedRec.tile[1]}`)
          : null;
        if (!tile) return null;
        return {
          tile,
          orientation: parseOrientation(placedRec.orientation, 'horizontal-normal'),
        };
      })
      .filter((placed): placed is NonNullable<typeof placed> => Boolean(placed)),
    leftEnd: Number(rec.leftEnd ?? 0),
    rightEnd: Number(rec.rightEnd ?? 0),
    leftEndIsDouble: Boolean(rec.leftEndIsDouble),
    rightEndIsDouble: Boolean(rec.rightEndIsDouble),
    hubDoubles: hubsRaw
      .map((hub, hubIndex) => {
        if (!hub || typeof hub !== 'object') return null;
        const hubRec = hub as Record<string, unknown>;
        const branchesRaw = Array.isArray(hubRec.branches) ? hubRec.branches : [];
        return {
          hubId:
            hubRec.hubId == null || !Number.isFinite(Number(hubRec.hubId))
              ? hubIndex
              : Number(hubRec.hubId),
          laneType: parseLaneType(hubRec.laneType),
          laneRef: hubRec.laneRef == null ? undefined : String(hubRec.laneRef),
          branchDepth:
            hubRec.branchDepth == null || !Number.isFinite(Number(hubRec.branchDepth))
              ? undefined
              : Number(hubRec.branchDepth),
          tileIndex: Number(hubRec.tileIndex ?? hubIndex),
          mainlineIndex:
            hubRec.mainlineIndex == null || !Number.isFinite(Number(hubRec.mainlineIndex))
              ? undefined
              : Number(hubRec.mainlineIndex),
          hubValue: Number(hubRec.hubValue ?? 0),
          leftSideFilled: Boolean(hubRec.leftSideFilled),
          rightSideFilled: Boolean(hubRec.rightSideFilled),
          isCrossed: Boolean(hubRec.isCrossed),
          branches: branchesRaw.map((branch) => {
            if (!branch || typeof branch !== 'object') return null;
            const branchRec = branch as Record<string, unknown>;
            const tilesRaw = Array.isArray(branchRec.tiles) ? branchRec.tiles : [];
            return {
              openEnd: Number(branchRec.openEnd ?? 0),
              openEndIsDouble: Boolean(branchRec.openEndIsDouble),
              tiles: tilesRaw
                .map((placed) => {
                  if (!placed || typeof placed !== 'object') return null;
                  const placedRec = placed as Record<string, unknown>;
                  const tile = Array.isArray(placedRec.tile)
                    ? parseTileKey(`${placedRec.tile[0]}|${placedRec.tile[1]}`)
                    : null;
                  if (!tile) return null;
                  return {
                    tile,
                    orientation: parseOrientation(placedRec.orientation, 'vertical-normal'),
                  };
                })
                .filter((placed): placed is NonNullable<typeof placed> => Boolean(placed)),
            };
          }) as unknown as BoardState['hubDoubles'][number]['branches'],
        };
      })
      .filter((hub): hub is NonNullable<typeof hub> => Boolean(hub)),
  };
}

export function buildAnalysisState(board: BoardState | null, hand: Tile[]): GameState {
  return {
    config: {
      maxPips: 6,
      tilesPerPlayer: 7,
      deadTileCount: 2,
      scoringMultiple: 5,
      blockedHandRule: 'lowestPips',
      endHandBonus: 'sumOpponentPenalties',
      winningScore: 60,
    },
    playerIds: ['you', 'opp'],
    players: {
      you: { id: 'you', hand, score: 0 },
      opp: { id: 'opp', hand: [], score: 0 },
    },
    board,
    boneyard: [],
    deadTiles: [],
    currentPlayerIndex: 0,
    handNumber: 1,
    handOpen: board !== null,
    handOver: false,
    gameOver: false,
    winnerId: null,
    consecutivePasses: 0,
    sequence: 0,
  };
}

function roundMetric(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function averageMetric(values: number[]): number {
  if (values.length === 0) return 0;
  return roundMetric(values.reduce((sum, value) => sum + value, 0) / values.length);
}

function weightedAverageMetric(
  values: number[],
  weights: number[],
): number {
  if (values.length === 0 || weights.length === 0) return 0;
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  if (totalWeight <= 0) return 0;
  const weightedSum = values.reduce((sum, value, index) => sum + value * (weights[index] ?? 0), 0);
  return roundMetric(weightedSum / totalWeight);
}

function variance(values: number[]): number {
  if (values.length === 0) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return values.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / values.length;
}

function tileMatchesValue(tile: Tile, pipValue: number): boolean {
  return tile.low === pipValue || tile.high === pipValue;
}

function tileMatchesTile(a: Tile, b: Tile): boolean {
  return a.low === b.low && a.high === b.high;
}

function countMatchingValueAfterPlay(hand: Tile[], tileToPlay: Tile, pipValue: number): number {
  let removed = false;
  let count = 0;

  for (const tile of hand) {
    if (!removed && tileMatchesTile(tile, tileToPlay)) {
      removed = true;
      continue;
    }
    if (tileMatchesValue(tile, pipValue)) {
      count += 1;
    }
  }

  return count;
}

function isNewSpinnerBranchOpportunity(
  board: BoardState | null,
  hand: Tile[],
  move: { tile: Tile; position: PlacementPosition },
): boolean {
  if (!board) return false;
  const branchPos = parseBranchPosition(move.position);
  if (!branchPos) return false;

  const hubIndex = board.hubDoubles.findIndex((hub, idx) => (hub.hubId ?? idx) === branchPos.hubIndex);
  const hub = hubIndex >= 0 ? board.hubDoubles[hubIndex] : null;
  if (!hub || !hub.isCrossed || hub.branches[branchPos.armIndex]) return false;

  const remainingMatches = countMatchingValueAfterPlay(hand, move.tile, hub.hubValue);
  return remainingMatches <= 1;
}

function analyzeGameStyle(game: GhostGameRow): GhostGameStyleSnapshot | null {
  const moveLog = normalizeMoveLog(game.move_log);
  if (moveLog.length === 0) return null;

  let totalPoints = 0;
  let playCount = 0;
  let doublesPlayed = 0;
  let branchesOpened = 0;
  let forcedDrawPlays = 0;
  let scoringWithoutDraw = 0;
  let scoringOpportunities = 0;
  let suppressedScoringOpportunities = 0;
  let spinnerControlOpportunities = 0;
  let spinnerControlDecisions = 0;
  let totalHandSize = 0;
  let attackIncreases = 0;
  let attackClosures = 0;
  const handScores = new Map<number, number>();

  for (const move of moveLog) {
    if (move.actor === 'ghost') continue;
    if (!move.tile_played || move.branch === 'draw' || move.branch === 'pass') continue;

    const tile = parseTileKey(move.tile_played);
    const board = parseGhostBoardState(move.board_state);
    const hand = move.hand_before.map((entry) => parseTileKey(entry)).filter((entry): entry is Tile => Boolean(entry));
    if (!tile) continue;

    playCount += 1;
    totalPoints += move.score_delta;
    totalHandSize += hand.length;
    if (tile.low === tile.high) doublesPlayed += 1;
    if (move.branch && move.branch !== 'left' && move.branch !== 'right' && move.branch !== 'main') {
      branchesOpened += 1;
    }
    if (move.forced_draw) {
      forcedDrawPlays += 1;
    } else if (move.score_delta > 0) {
      scoringWithoutDraw += 1;
    }

    const handNumber = Number.isFinite(move.hand_number) ? Number(move.hand_number) : move.turn;
    handScores.set(handNumber, (handScores.get(handNumber) ?? 0) + move.score_delta);

    const state = buildAnalysisState(board, hand);
    const legalMoves = getLegalMoves(state, 'you').filter(
      (candidate): candidate is { type: 'play'; tile: Tile; position: PlacementPosition } =>
        candidate.type === 'play',
    );
    const riskySpinnerBranchMoves = legalMoves.filter((candidate) =>
      isNewSpinnerBranchOpportunity(board, hand, candidate),
    );
    if (riskySpinnerBranchMoves.length > 0) {
      spinnerControlOpportunities += 1;
      const choseRiskySpinnerBranch = riskySpinnerBranchMoves.some(
        (candidate) =>
          tileMatchesTile(candidate.tile, tile) && candidate.position === (move.branch ?? 'left'),
      );
      if (!choseRiskySpinnerBranch) {
        spinnerControlDecisions += 1;
      }
    }
    const legalScores = legalMoves.map((candidate) =>
      computePlayScore(simulatePlacement(board, candidate.tile, candidate.position), state.config),
    );
    const hadScoringOpportunity = legalScores.some((score) => score >= 5);
    if (hadScoringOpportunity) {
      scoringOpportunities += 1;
      if (move.score_delta < 5) suppressedScoringOpportunities += 1;
    }

    const afterBoard = simulatePlacement(board, tile, (move.branch ?? 'left') as PlacementPosition);
    const beforeOpenEnds = getOpenEnds(board).length;
    const afterOpenEnds = getOpenEnds(afterBoard).length;
    if (afterOpenEnds > beforeOpenEnds) {
      attackIncreases += 1;
    } else if (afterOpenEnds < beforeOpenEnds) {
      attackClosures += 1;
    }
  }

  if (playCount === 0) return null;

  const avgPerTurn = playCount > 0 ? totalPoints / playCount : 0;
  const aboveAvgTurns = Array.from(handScores.values()).filter((score) => score >= avgPerTurn).length;
  const consistency = handScores.size > 0 ? aboveAvgTurns / handScores.size : 0;
  return {
    gameId: game.id,
    playedAt: game.played_at,
    scoringBias: roundMetric(Math.min(1, totalPoints / (playCount * 10))),
    doublePriority: roundMetric(Math.min(1, doublesPlayed / playCount)),
    branchingFrequency: roundMetric(Math.min(1, branchesOpened / playCount)),
    spinnerControl: roundMetric(
      spinnerControlOpportunities === 0 ? 0 : spinnerControlDecisions / spinnerControlOpportunities,
    ),
    avgTurnPoints: roundMetric(totalPoints / playCount),
    drawPriority: roundMetric(
      forcedDrawPlays + scoringWithoutDraw === 0
        ? 0
        : forcedDrawPlays / (forcedDrawPlays + scoringWithoutDraw),
    ),
    pointSuppression: roundMetric(
      scoringOpportunities === 0 ? 0 : suppressedScoringOpportunities / scoringOpportunities,
    ),
    handSize: roundMetric(totalHandSize / playCount),
    attackSetup: roundMetric(
      attackIncreases + attackClosures === 0
        ? 0.5
        : attackIncreases / (attackIncreases + attackClosures),
    ),
    consistency: roundMetric(consistency),
  };
}

function buildStyleProfileFromSnapshots(
  snapshots: GhostGameStyleSnapshot[],
): GhostStyleProfile | null {
  if (snapshots.length === 0) return null;
  const weights = snapshots.map((_, index) => roundMetric(Math.pow(0.85, index)));
  const gameCount = snapshots.length;
  const confidence =
    gameCount < 5
      ? roundMetric((gameCount / 5) * 0.5)
      : gameCount < 15
        ? roundMetric(0.5 + ((gameCount - 5) / 10) * 0.35)
        : roundMetric(Math.min(1, 0.85 + Math.min(gameCount - 15, 5) / 5 * 0.15));

  return {
    scoringBias: weightedAverageMetric(snapshots.map((entry) => entry.scoringBias), weights),
    doublePriority: weightedAverageMetric(snapshots.map((entry) => entry.doublePriority), weights),
    branchingFrequency: weightedAverageMetric(snapshots.map((entry) => entry.branchingFrequency), weights),
    spinnerControl: weightedAverageMetric(snapshots.map((entry) => entry.spinnerControl), weights),
    avgTurnPoints: weightedAverageMetric(snapshots.map((entry) => entry.avgTurnPoints), weights),
    drawPriority: weightedAverageMetric(snapshots.map((entry) => entry.drawPriority), weights),
    pointSuppression: weightedAverageMetric(snapshots.map((entry) => entry.pointSuppression), weights),
    handSize: weightedAverageMetric(snapshots.map((entry) => entry.handSize), weights),
    attackSetup: weightedAverageMetric(snapshots.map((entry) => entry.attackSetup), weights),
    consistency: weightedAverageMetric(snapshots.map((entry) => entry.consistency), weights),
    confidence,
  };
}

/** Exported for the equality proof in ghostProfileSelect.test.ts. */
export function buildCompositeLog(
  games: GhostGameRow[],
  styleGames: GhostGameRow[],
  previousLog?: CompositeStyleSource | null,
): GhostCompositeLog {
  const states = new Map<
    string,
    {
      turn: number;
      boardState: string;
      candidates: Map<string, GhostCompositeCandidate>;
    }
  >();

  for (const game of games) {
    const moveLog = normalizeMoveLog(game.move_log);
    for (const move of moveLog) {
      if (move.actor === 'ghost') continue;
      if (!move.tile_played) continue;
      const key = `${move.turn}::${move.board_state}`;
      const candidateKey = `${move.tile_played}::${move.branch ?? ''}`;
      const state = states.get(key) ?? {
        turn: move.turn,
        boardState: move.board_state,
        candidates: new Map<string, GhostCompositeCandidate>(),
      };
      const existing = state.candidates.get(candidateKey);
      if (existing) {
        existing.count += 1;
        existing.bestScoreDelta = Math.max(existing.bestScoreDelta, move.score_delta);
      } else {
        state.candidates.set(candidateKey, {
          tilePlayed: move.tile_played,
          branch: move.branch,
          count: 1,
          bestScoreDelta: move.score_delta,
        });
      }
      states.set(key, state);
    }
  }

  const compositeStates: GhostCompositeState[] = Array.from(states.entries())
    .map(([key, state]) => {
      const candidates = Array.from(state.candidates.values()).sort((a, b) => {
        if (a.count !== b.count) return b.count - a.count;
        if (a.bestScoreDelta !== b.bestScoreDelta) return b.bestScoreDelta - a.bestScoreDelta;
        if (a.tilePlayed !== b.tilePlayed) return a.tilePlayed.localeCompare(b.tilePlayed);
        return (a.branch ?? '').localeCompare(b.branch ?? '');
      });
      return {
        key,
        turn: state.turn,
        boardState: state.boardState,
        recommendedMove: candidates[0],
        candidates,
      };
    })
    .sort((a, b) => {
      if (a.turn !== b.turn) return a.turn - b.turn;
      return a.boardState.localeCompare(b.boardState);
    });

  const existingSnapshots = new Map<string, GhostGameStyleSnapshot>();
  if (previousLog?.recentGameStyles) {
    for (const snapshot of previousLog.recentGameStyles) {
      existingSnapshots.set(snapshot.gameId, snapshot);
    }
  }

  const recentGameStyles = styleGames
    .map((game) => {
      const existing = existingSnapshots.get(game.id);
      if (existing) return existing;
      return analyzeGameStyle(game);
    })
    .filter((entry): entry is GhostGameStyleSnapshot => Boolean(entry))
    // Redundant now that the caller fetches exactly this many, kept as the bound
    // of record so a wider fetch cannot silently widen the style window.
    .slice(0, GHOST_COMPOSITE_GAME_WINDOW);

  return {
    generatedAt: new Date().toISOString(),
    sourceGameIds: games.map((game) => game.id),
    states: compositeStates,
    recentGameStyles,
  };
}

function computeAverageScore(games: GhostGameRow[]): number | null {
  if (games.length === 0) return null;
  const total = games.reduce((sum, game) => sum + Number(game.final_score ?? 0), 0);
  return Math.round((total / games.length) * 10) / 10;
}

function isGhostRatingEligible(finalScore: number | null | undefined, opponentScore: number | null | undefined): boolean {
  return Math.max(Number(finalScore ?? 0), Number(opponentScore ?? 0)) >= 10;
}

export function computeFritzRatingChange(
  playerRating: number,
  playerScore: number,
  opponentScore: number,
  gamesPlayed: number,
): { newRating: number; delta: number } {
  const k = gamesPlayed < 20 ? 40 : gamesPlayed < 50 ? 32 : 20;
  const opponentRating = 1000;
  const expected = 1 / (1 + Math.pow(10, (opponentRating - playerRating) / 400));
  const total = Math.max(1, playerScore + opponentScore);
  const margin = Math.abs(playerScore - opponentScore) / total;
  const marginMultiplier = Math.log(margin * 10 + 1) / Math.log(11) + 0.5;
  const actual = playerScore > opponentScore ? 1 : 0;
  const delta = Math.round(k * (actual - expected) * marginMultiplier);
  return { newRating: playerRating + delta, delta };
}

/**
 * Serialized-byte ceiling for `compositeLog.states` in a profile-summary
 * response.
 *
 * `states` is ~99.7% of this payload: each entry carries an ~800-character
 * `boardState`, repeated verbatim inside `key`, so one state costs ~2.2 KB. The
 * heaviest live profile holds 1,190 of them — a 2.6 MB response returned on
 * every app load for every signed-in user, uncompressed.
 *
 * The size is not driven by lifetime games — `buildCompositeLog` already reads
 * only the last 20 — but by how many distinct positions those games visit, so
 * an active account reaches multi-megabyte responses on its own.
 */
export const COMPOSITE_LOG_STATE_BUDGET_BYTES = 256_000;

/** Repeat count for a state — how often this position recurred across games. */
function compositeStateWeight(state: GhostCompositeState): number {
  return state.candidates.reduce((sum, candidate) => sum + candidate.count, 0);
}

/**
 * Trims `compositeLog.states` to a byte budget, keeping the states most likely
 * to be matched again.
 *
 * The client uses these purely as a lookup: `pickCompositeMove` fingerprints the
 * live board and takes the bucket that matches, falling back to
 * `pickStyleWeightedMove` when nothing does. Dropping a state therefore costs at
 * most one composite match, never correctness — so the states worth keeping are
 * the ones that recurred most (high candidate count) and earliest (low turn),
 * since late-game positions are close to unique and essentially never re-match.
 *
 * Whole states only: a truncated `boardState` would silently mis-fingerprint.
 */
export function capCompositeLogStates(
  log: GhostCompositeLog | null,
  budgetBytes: number = COMPOSITE_LOG_STATE_BUDGET_BYTES,
): GhostCompositeLog | null {
  if (!log) return null;
  const states = log.states ?? [];
  if (JSON.stringify(states).length <= budgetBytes) return log;

  const ranked = [...states].sort((a, b) => {
    const weightDelta = compositeStateWeight(b) - compositeStateWeight(a);
    if (weightDelta !== 0) return weightDelta;
    if (a.turn !== b.turn) return a.turn - b.turn;
    return a.key.localeCompare(b.key);
  });

  const kept: GhostCompositeState[] = [];
  // Opening `[`, closing `]`, and one `,` per entry after the first.
  let used = 2;
  for (const state of ranked) {
    const cost = JSON.stringify(state).length + (kept.length > 0 ? 1 : 0);
    if (used + cost > budgetBytes) break;
    used += cost;
    kept.push(state);
  }

  // Restore the engine's own ordering so the retained slice reads the same way.
  kept.sort((a, b) => {
    if (a.turn !== b.turn) return a.turn - b.turn;
    return a.boardState.localeCompare(b.boardState);
  });

  return { ...log, states: kept };
}

function sameGameIds(a: readonly string[] | null | undefined, b: readonly string[]): boolean {
  return Array.isArray(a) && a.length === b.length && a.every((id, i) => id === b[i]);
}

/**
 * E2: on an app load the summary used to rebuild the composite log from the
 * last 20 games' `move_log`s (median 86 KB each, ~1.7 MB per call). The
 * completion path already stores that exact log, capped, in ghost_profiles.
 * It is served when it was written by the current builder from exactly the
 * player's latest games, which is the same input a rebuild would use, so the
 * result is the same. Anything else (a log from before the version stamp, a
 * builder change, games it didn't see) falls back to the rebuild.
 */
export async function getGhostProfileSummary(userId: string): Promise<GhostProfileSummary> {
  // A read never creates the row: a player with none yet gets the default summary, and the row is made where a game is completed.
  const profile = (await fetchGhostProfileStyleSource(userId)) ?? {
    user_id: userId,
    ghost_rating: 800,
    games_played: 0,
    recentGameStyles: null,
  };
  const latest = await fetchRecentGhostGameScores(userId, GHOST_COMPOSITE_GAME_WINDOW);
  if (
    latest.length > 0 &&
    profile.compositeBuilderVersion === GHOST_COMPOSITE_BUILDER_VERSION &&
    sameGameIds(profile.compositeSourceGameIds, latest.map((game) => game.id))
  ) {
    const stored = await fetchStoredCompositeLog(userId);
    if (stored) {
      return {
        ghostRating: Number(profile.ghost_rating ?? 800),
        gamesPlayed: Number(profile.games_played ?? latest.length ?? 0),
        avgScore: computeAverageScore(latest as GhostGameRow[]),
        recentScores: latest.map((game) => Number(game.final_score ?? 0)).reverse(),
        paddingGames: Math.max(0, 5 - latest.length),
        compositeLog: capCompositeLogStates(stored),
        styleProfile: buildStyleProfileFromSnapshots(stored.recentGameStyles),
      };
    }
  }
  return rebuildGhostProfileSummary(profile, userId);
}

async function rebuildGhostProfileSummary(
  profile: GhostProfileStyleRow,
  userId: string,
): Promise<GhostProfileSummary> {
  const styleGames = await fetchRecentGhostGames(userId, GHOST_COMPOSITE_GAME_WINDOW);
  const recentGames = styleGames.slice(0, GHOST_COMPOSITE_GAME_WINDOW);
  const previousStyles: CompositeStyleSource | null = profile.recentGameStyles
    ? { recentGameStyles: profile.recentGameStyles }
    : null;
  const compositeLog =
    recentGames.length > 0 ? buildCompositeLog(recentGames, styleGames, previousStyles) : null;
  const styleProfile = compositeLog
    ? buildStyleProfileFromSnapshots(compositeLog.recentGameStyles)
    : null;

  return {
    ghostRating: Number(profile.ghost_rating ?? 800),
    gamesPlayed: Number(profile.games_played ?? recentGames.length ?? 0),
    avgScore: computeAverageScore(recentGames),
    recentScores: recentGames.map((game) => Number(game.final_score ?? 0)).reverse(),
    paddingGames: Math.max(0, 5 - recentGames.length),
    // Capped for the wire only — the full log stays in ghost_profiles, and the
    // training paths that rebuild it are untouched.
    compositeLog: capCompositeLogStates(compositeLog),
    styleProfile,
  };
}

export class GhostProfileNotFoundError extends Error {
  constructor(username: string) {
    super(`Ghost profile not found for @${username}.`);
    this.name = 'GhostProfileNotFoundError';
  }
}

export async function getGhostProfileSummaryByUsername(
  username: string,
): Promise<{ userId: string; username: string; summary: GhostProfileSummary }> {
  const profile = await fetchProfileByUsername(username);
  if (!profile) {
    throw new GhostProfileNotFoundError(username.trim().replace(/^@/, ''));
  }
  const summary = await getGhostProfileSummary(profile.id);
  return {
    userId: profile.id,
    username: profile.username,
    summary,
  };
}

async function persistFritzGhostTrainingProfile(params: {
  userId: string;
  profile: GhostProfileRow;
}): Promise<void> {
  const styleGames = await fetchRecentGhostGames(params.userId, GHOST_COMPOSITE_GAME_WINDOW);
  const recentGames = styleGames.slice(0, GHOST_COMPOSITE_GAME_WINDOW);
  const compositeLog = buildCompositeLog(recentGames, styleGames, params.profile.composite_log);
  const styleProfile = buildStyleProfileFromSnapshots(compositeLog.recentGameStyles);
  await updateGhostStyle(params.userId, compositeLog, styleProfile);
}

async function refreshGhostStyle(userId: string): Promise<{ compositeLog: GhostCompositeLog; styleProfile: GhostStyleProfile | null }> {
  const profile = await ensureGhostProfileStyleSource(userId);
  const styleGames = await fetchRecentGhostGames(userId, GHOST_COMPOSITE_GAME_WINDOW);
  const recentGames = styleGames.slice(0, GHOST_COMPOSITE_GAME_WINDOW);
  const previousStyles: CompositeStyleSource | null = profile.recentGameStyles
    ? { recentGameStyles: profile.recentGameStyles }
    : null;
  const compositeLog = buildCompositeLog(recentGames, styleGames, previousStyles);
  const styleProfile = buildStyleProfileFromSnapshots(compositeLog.recentGameStyles);
  await updateGhostStyle(userId, compositeLog, styleProfile);
  return { compositeLog, styleProfile };
}

/** A row of `ghost_deferred_completions`, replayed with the exact parameters stored at match time. */
export type DeferredGhostSeat = {
  user_id: string;
  match_id: string;
  final_score: number;
  opponent_score: number;
  move_log: GhostMoveLogEntry[];
  mode: 'ghost' | 'fritz';
  opponent_rating: number | null;
  apply_rating: boolean;
};

/**
 * Replays one deferred seat through the same idempotent RPC (one receipt per (user, match)), then
 * rebuilds the style profile as the original completion would have. `'waiting_for_contract'` means
 * the legacy constraint still exists: nothing was written and nothing should be retried yet.
 */
export async function completeDeferredGhostSeat(row: DeferredGhostSeat): Promise<'completed' | 'waiting_for_contract'> {
  const outcome = await commitGhostRating({
    userId: row.user_id,
    matchId: row.match_id,
    finalScore: row.final_score,
    opponentScore: row.opponent_score,
    trainingMoveLog: row.move_log,
    mode: row.mode,
    opponentRating: row.opponent_rating,
    applyRating: row.apply_rating,
  });
  if (outcome.status === GHOST_DEFERRED_LEGACY_MATCH_UNIQUENESS) return 'waiting_for_contract';
  if (row.mode === 'ghost') await refreshGhostStyle(row.user_id);
  return 'completed';
}


export async function completeGhostGame(params: {
  userId: string;
  finalScore: number;
  opponentScore: number;
  moveLog: GhostMoveLogEntry[];
  playerMoveLog?: GhostMoveLogEntry[];
  opponentUserId?: string | null;
  matchId?: string | null;
  applyGlicko?: boolean;
}): Promise<{
  newRating: number;
  ratingDelta: number;
  glickoRating: number | null;
  glickoDelta: number | null;
  playerScore: number;
  ghostScore: number;
  playerWon: boolean;
  compositeLog: GhostCompositeLog;
  styleProfile: GhostStyleProfile | null;
  /**
   * True only when this account's Ghost work was durably deferred (pre-contract, second human
   * account of one match). The numeric/composite fields are then NOT meaningful; the match itself
   * is still complete and the deferred seat is replayed by the deferred-Ghost drain.
   */
  ghostDeferred?: true;
}> {
  log.info({
    userId: params.userId,
    opponentUserId: params.opponentUserId,
  }, 'called');

  const isFritz = Boolean(params.opponentUserId && isFritzId(params.opponentUserId));
  const trainingMoveLog = normalizeMoveLog(
    isFritz && Array.isArray(params.playerMoveLog) && params.playerMoveLog.length > 0
      ? params.playerMoveLog
      : params.moveLog,
  );
  const isRatingEligible = isGhostRatingEligible(params.finalScore, params.opponentScore);
  if (!params.matchId) throw new Error('Ghost completion requires a verified match ID.');

  if (isFritz) {
    const trainingRating = await commitGhostRating({
      userId: params.userId,
      matchId: params.matchId,
      finalScore: params.finalScore,
      opponentScore: params.opponentScore,
      trainingMoveLog,
      mode: 'fritz',
      opponentRating: 1000,
      applyRating: isRatingEligible && params.applyGlicko !== false,
    });
    if (trainingRating.status !== undefined) {
      // The legacy-constraint deferral is only meaningful for two human accounts sharing one match.
      throw new Error(`Unexpected Ghost completion status for Fritz match: ${trainingRating.status}`);
    }
    const profile = await ensureGhostProfile(params.userId);
    let glickoRating: number | null = null;
    let glickoDelta: number | null = null;

    const rankingProfiles = await supabaseFetch<RankingProfileRow[]>(
      `/rest/v1/profiles?select=id,glicko_rating,glicko_rd&id=eq.${encodeURIComponent(params.userId)}&limit=1`,
      { method: 'GET' },
    );
    const rankingProfile = rankingProfiles[0];
    if (!rankingProfile) {
      throw new Error('Ranking profile not found for Fritz match.');
    }

    if (isRatingEligible && params.applyGlicko !== false) {
      const now = new Date().toISOString();
      const fritzId = params.opponentUserId ?? FRITZ_ELITE_ID;
      // RK-2 (HARDENING_PLAN §8.3): route through the idempotent insert —
      // this branch is reachable from gameOverPersistence.ts's retry-on-
      // any-throw wrapper around persistGameOverOnce(), where a later,
      // unrelated failure in the same call can re-invoke this insert for an
      // already-recorded match.
      const insertResult = await insertRankedGameIdempotent({
        playerId: params.userId,
        opponentId: fritzId,
        playerScore: Math.round(params.finalScore),
        opponentScore: Math.round(params.opponentScore),
        gameType: 'fritz',
        ratingTreatment: 'standard',
            completionCause: 'completed',
        opponentRating: getFritzConfig(fritzId).rating,
        opponentRd: getFritzConfig(fritzId).rd,
        playedAt: now,
        ratingBefore: rankingProfile.glicko_rating,
        rdBefore: rankingProfile.glicko_rd,
        ratingAfter: null,
        source: params.matchId
          ? { sourceType: 'verified_single_player', sourceMatchId: params.matchId }
          : null,
      });

      if (!insertResult.isNew) {
        log.info(
          { userId: params.userId, matchId: params.matchId },
          'ghost/fritz ranked game already recorded for this sourceMatchId — skipping duplicate rating application',
        );
        glickoRating = rankingProfile.glicko_rating;
        glickoDelta = 0;
      } else {
        const ratingResult = await processRatingPeriod(params.userId);
        glickoRating = ratingResult.newRating;
        glickoDelta = ratingResult.delta;
      }
    } else {
      glickoRating = rankingProfile.glicko_rating;
      glickoDelta = 0;
    }

    // Counted until it settles so the cutover gate can prove no deferred
    // training write is still pending; registered while the completion unit
    // that owns it is still held, so there is no uncounted gap.
    void trackDeferredRatingWork(persistFritzGhostTrainingProfile({
      userId: params.userId,
      profile,
    })).catch((error) => {
      log.warn({
        userId: params.userId,
        error: error instanceof Error ? error.message : String(error),
      }, 'deferred Fritz training persistence failed');
    });

    return {
      newRating: trainingRating.newRating,
      ratingDelta: 0,
      glickoRating,
      glickoDelta,
      playerScore: Math.round(params.finalScore),
      ghostScore: Math.round(params.opponentScore),
      playerWon: params.finalScore > params.opponentScore,
      // Same cap as the profile fetch: the client writes this straight into the
      // ghostProfile the bot reads, so an uncapped value here would leave that
      // object flipping between capped and uncapped after every match.
      compositeLog: capCompositeLogStates(
        profile.composite_log ? withoutBuilderVersion(profile.composite_log) : null,
      ) ?? {
        generatedAt: new Date().toISOString(),
        sourceGameIds: [],
        states: [],
        recentGameStyles: [],
      },
      styleProfile: profile.style_profile,
    };
  }

  // Ghost path: this profile only feeds buildCompositeLog (which reads
  // recentGameStyles), the rating and the games count — the log returned to the
  // client below is the rebuilt one, never the stored column. The Fritz branch
  // above is different and deliberately still reads the full column.
  const opponentProfile =
    params.opponentUserId && params.opponentUserId !== params.userId
      ? await fetchGhostProfileRating(params.opponentUserId)
      : null;
  const ratingEligibleAndVerified = isRatingEligible && params.applyGlicko !== false;
  const rating = await commitGhostRating({
    userId: params.userId,
    matchId: params.matchId,
    finalScore: params.finalScore,
    opponentScore: params.opponentScore,
    trainingMoveLog,
    mode: 'ghost',
    opponentRating: params.opponentUserId ? Number(opponentProfile?.ghost_rating ?? 1000) : null,
    applyRating: ratingEligibleAndVerified,
  });
  if (rating.status === GHOST_DEFERRED_LEGACY_MATCH_UNIQUENESS) {
    log.warn(
      { userId: params.userId, matchId: params.matchId },
      'ghost completion durably deferred: legacy global match_id constraint still present (pre-contract)',
    );
    return {
      newRating: 0,
      ratingDelta: 0,
      glickoRating: null,
      glickoDelta: null,
      playerScore: Math.round(params.finalScore),
      ghostScore: Math.round(params.opponentScore),
      playerWon: params.finalScore > params.opponentScore,
      compositeLog: { generatedAt: new Date().toISOString(), sourceGameIds: [], states: [], recentGameStyles: [] },
      styleProfile: null,
      ghostDeferred: true,
    };
  }
  const { compositeLog, styleProfile } = await refreshGhostStyle(params.userId);

  return {
    newRating: rating.newRating,
    ratingDelta: rating.ratingDelta,
    glickoRating: null,
    glickoDelta: null,
    playerScore: Math.round(params.finalScore),
    ghostScore: Math.round(params.opponentScore),
    playerWon: params.finalScore > params.opponentScore,
    compositeLog,
    styleProfile,
  };
}
