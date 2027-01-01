import { createHash } from 'crypto';
import { isDailyFritzNewcomerAttempt } from '../../dailyFritzNewcomerRamp';
import { removeGuests } from '../../guests/guestEligibility';
import { excludeGuestOrigin, guestOriginColumn, guestOriginFetch } from '../../guests/guestOrigin';
import {
  generateDailyFritzRun,
  generateSingleDailyFritzGameHand,
  resolveDailyFritzLeaderboardRankingVersion,
  sortDailyFritzLeaderboard,
  type DailyFritzRankingVersion,
  type DailyFritzAttemptStatus,
  type DailyFritzHandDeal,
  type DailyFritzLeaderboardEntry,
  type DailyFritzRunStatus,
  type DailyFritzSetGameNumber,
  type DailyFritzSetGameResult,
  type DailyFritzSetResult,
  type DailyFritzTier,
} from '../../dailyFritz';
import {
  getDailyFritzPublishedSetScore,
  getDailyFritzSkunkLossRank,
  getDailyFritzSkunkWinRank,
  normalizeDailyFritzSetSkunkFields,
} from '../../dailyFritzSkunk';
import { supabaseFetch } from '../../supabaseUtils';
import { getDailyFritzVerificationStatus } from '../routes/dailyFritzVerificationPolicy';
import { computeStreak, streakWindowStartKey } from '../../dailyStreak';
import { isDailyFritzTransactionalAuthorityEnabled } from '../../dailyFritzAuthorityFeature';
import { DAILY_FRITZ_RECOVERY_RESULT_FIELDS, projectDailyFritzRecoveryResult, type DailyFritzRecoveryCandidate } from '../../dailyFritzRecoveryProjection';
import {
  isDailyFritzMemoryStoreEnabled,
  memoryCreateAttempt,
  memoryGetAttempt,
  memoryGetAttemptById,
  memoryGetRun,
  memoryListAttemptsForDate,
  memoryListAttemptsForUser,
  memoryListStrandedAttempts,
  memoryUpsertAttempt,
  memoryUpsertRun,
} from './dailyFritzMemoryStore';

const DAILY_FRITZ_ATTEMPT_LEGACY_COLUMNS =
  'id,run_date,user_id,status,current_hand_index,started_at,completed_at,verified_match_id,completion_hash,result,final_score,opponent_score,point_diff,won,moves_used,hands_played';
const DAILY_FRITZ_ATTEMPT_AUTHORITY_COLUMNS =
  'current_game_number,revision,challenge_id,challenge_contract_version,generation_version,game_rules_version,transcript_protocol_version,fritz_policy_version,ranking_version,authority_schema_version';
const getDailyFritzAttemptSelect = (): string => isDailyFritzTransactionalAuthorityEnabled()
  ? `${DAILY_FRITZ_ATTEMPT_LEGACY_COLUMNS},${DAILY_FRITZ_ATTEMPT_AUTHORITY_COLUMNS}${guestOriginColumn()}`
  : `${DAILY_FRITZ_ATTEMPT_LEGACY_COLUMNS}${guestOriginColumn()}`;

export type DailyFritzRunRow = {
  run_date: string;
  seed: string;
  fritz_tier: DailyFritzTier;
  deal_size: number;
  winning_score: number;
  status: DailyFritzRunStatus;
  hand_deals: DailyFritzHandDeal[];
  generated_at: string;
  invalidated_at: string | null;
  metadata: Record<string, unknown> | null;
};

export type DailyFritzAttemptRow = {
  guest_origin?: boolean;
  id: string;
  run_date: string;
  user_id: string;
  status: DailyFritzAttemptStatus;
  current_hand_index: number;
  current_game_number?: number;
  revision?: number;
  challenge_id?: string | null;
  challenge_contract_version?: number | null;
  generation_version?: number | null;
  game_rules_version?: number | null;
  transcript_protocol_version?: number | null;
  fritz_policy_version?: number | null;
  ranking_version?: number | null;
  authority_schema_version?: number;
  started_at: string;
  completed_at: string | null;
  verified_match_id: string | null;
  completion_hash: string | null;
  result: Record<string, unknown> | null;
  final_score: number | null;
  opponent_score: number | null;
  point_diff: number | null;
  won: boolean | null;
  moves_used: number | null;
  hands_played: number | null;
};

export type DailyFritzRunRecord = {
  runDate: string;
  seed: string;
  fritzTier: DailyFritzTier;
  dealSize: 7 | 14;
  winningScore: number;
  status: DailyFritzRunStatus;
  handDeals: DailyFritzHandDeal[];
  generatedAt: string;
  invalidatedAt: string | null;
  metadata: Record<string, unknown> | null;
};

export type DailyFritzRunSummary = {
  runDate: string;
  fritzTier: DailyFritzTier;
  dealSize: 7 | 14;
  winningScore: number;
  status: DailyFritzRunStatus;
};

export type DailyFritzAttemptRecord = {
  guestOrigin?: boolean;
  id: string;
  runDate: string;
  userId: string;
  status: DailyFritzAttemptStatus;
  currentHandIndex: number;
  currentGameNumber: DailyFritzSetGameNumber;
  revision: number;
  challengeId: string | null;
  challengeContractVersion: number | null;
  generationVersion: number | null;
  gameRulesVersion: number | null;
  transcriptProtocolVersion: number | null;
  fritzPolicyVersion: number | null;
  rankingVersion: number | null;
  authoritySchemaVersion: number;
  startedAt: string;
  completedAt: string | null;
  verifiedMatchId: string | null;
  completionHash: string | null;
  result: Record<string, unknown> | null;
  finalScore: number | null;
  opponentScore: number | null;
  pointDiff: number | null;
  won: boolean | null;
  movesUsed: number | null;
  handsPlayed: number | null;
};
export const dailyFritzRunCache = new Map<string, DailyFritzRunRecord>();
export function normalizeDailyFritzTier(value: unknown): DailyFritzTier | null {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (raw === 'rookie' || raw === 'standard' || raw === 'elite' || raw === 'master') {
    return raw;
  }
  return null;
}

export function normalizeDailyFritzStatus(value: unknown): DailyFritzRunStatus | null {
  return value === 'live' || value === 'archived' || value === 'invalidated' ? value : null;
}

export function isTile(value: unknown): value is { low: number; high: number } {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return Number.isInteger(rec.low) && Number.isInteger(rec.high)
    && Number(rec.low) >= 0 && Number(rec.low) <= 6
    && Number(rec.high) >= 0 && Number(rec.high) <= 6;
}

export function normalizeTile(value: unknown): { low: number; high: number } | null {
  if (Array.isArray(value) && value.length === 2) {
    const low = Number(value[0]);
    const high = Number(value[1]);
    if (!Number.isInteger(low) || !Number.isInteger(high) || low < 0 || high < 0 || low > 6 || high > 6) return null;
    return { low: Math.min(low, high), high: Math.max(low, high) };
  }
  if (!isTile(value)) return null;
  return {
    low: Math.min(value.low, value.high),
    high: Math.max(value.low, value.high),
  };
}

export function normalizeTileArray(value: unknown): { low: number; high: number }[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((tile) => normalizeTile(tile))
    .filter((tile): tile is { low: number; high: number } => Boolean(tile));
}

export function normalizeDailyFritzHandDeal(value: unknown): DailyFritzHandDeal | null {
  if (!value || typeof value !== 'object') return null;
  const rec = value as Record<string, unknown>;
  const playerTiles = normalizeTileArray(rec.player_tiles);
  const fritzTiles = normalizeTileArray(rec.fritz_tiles);
  const boneyard = normalizeTileArray(rec.boneyard);
  const locked = normalizeTileArray(rec.locked);
  if (playerTiles.length === 0 || fritzTiles.length === 0) return null;
  return {
    player_tiles: playerTiles,
    fritz_tiles: fritzTiles,
    boneyard,
    locked,
  };
}

export function toDailyFritzRunRecord(row: DailyFritzRunRow): DailyFritzRunRecord | null {
  const fritzTier = normalizeDailyFritzTier(row.fritz_tier);
  const status = normalizeDailyFritzStatus(row.status);
  const dealSize = Number(row.deal_size) === 14 ? 14 : Number(row.deal_size) === 7 ? 7 : null;
  const handDealsRaw = Array.isArray(row.hand_deals) ? row.hand_deals : [];
  const handDeals = handDealsRaw
    .map((deal) => normalizeDailyFritzHandDeal(deal))
    .filter((deal): deal is DailyFritzHandDeal => Boolean(deal));
  if (!fritzTier || !status || !dealSize || handDeals.length !== 12) return null;
  return {
    runDate: row.run_date,
    seed: row.seed,
    fritzTier,
    dealSize,
    winningScore: Number(row.winning_score) || 60,
    status,
    handDeals,
    generatedAt: row.generated_at,
    invalidatedAt: row.invalidated_at,
    metadata: row.metadata ?? null,
  };
}

export function toDailyFritzRunRow(record: DailyFritzRunRecord): DailyFritzRunRow {
  return {
    run_date: record.runDate,
    seed: record.seed,
    fritz_tier: record.fritzTier,
    deal_size: record.dealSize,
    winning_score: record.winningScore,
    status: record.status,
    hand_deals: record.handDeals,
    generated_at: record.generatedAt,
    invalidated_at: record.invalidatedAt,
    metadata: record.metadata,
  };
}

export function toDailyFritzAttemptRecord(row: DailyFritzAttemptRow): DailyFritzAttemptRecord {
  return {
    guestOrigin: row.guest_origin === true,
    id: row.id,
    runDate: row.run_date,
    userId: row.user_id,
    status: row.status,
    currentHandIndex: Number(row.current_hand_index) || 0,
    currentGameNumber: normalizeDailyFritzSetGameNumber(Number(row.current_game_number)) ?? 1,
    revision: Math.max(0, Number(row.revision) || 0),
    challengeId: typeof row.challenge_id === 'string' ? row.challenge_id : null,
    challengeContractVersion: row.challenge_contract_version == null ? null : Number(row.challenge_contract_version),
    generationVersion: row.generation_version == null ? null : Number(row.generation_version),
    gameRulesVersion: row.game_rules_version == null ? null : Number(row.game_rules_version),
    transcriptProtocolVersion: row.transcript_protocol_version == null ? null : Number(row.transcript_protocol_version),
    fritzPolicyVersion: row.fritz_policy_version == null ? null : Number(row.fritz_policy_version),
    rankingVersion: row.ranking_version == null ? null : Number(row.ranking_version),
    authoritySchemaVersion: Math.max(1, Number(row.authority_schema_version) || 1),
    startedAt: row.started_at,
    completedAt: row.completed_at,
    verifiedMatchId: row.verified_match_id,
    completionHash: row.completion_hash,
    result: row.result ?? null,
    finalScore: row.final_score == null ? null : Number(row.final_score),
    opponentScore: row.opponent_score == null ? null : Number(row.opponent_score),
    pointDiff: row.point_diff == null ? null : Number(row.point_diff),
    won: typeof row.won === 'boolean' ? row.won : null,
    movesUsed: row.moves_used == null ? null : Number(row.moves_used),
    handsPlayed: row.hands_played == null ? null : Number(row.hands_played),
  };
}

export function toDailyFritzAttemptRow(record: DailyFritzAttemptRecord): DailyFritzAttemptRow {
  return {
    id: record.id,
    run_date: record.runDate,
    user_id: record.userId,
    status: record.status,
    current_hand_index: record.currentHandIndex,
    ...(isDailyFritzTransactionalAuthorityEnabled() ? {
      current_game_number: record.currentGameNumber,
      revision: record.revision,
      challenge_id: record.challengeId,
      challenge_contract_version: record.challengeContractVersion,
      generation_version: record.generationVersion,
      game_rules_version: record.gameRulesVersion,
      transcript_protocol_version: record.transcriptProtocolVersion,
      fritz_policy_version: record.fritzPolicyVersion,
      ranking_version: record.rankingVersion,
      authority_schema_version: record.authoritySchemaVersion,
    } : {}),
    started_at: record.startedAt,
    completed_at: record.completedAt,
    verified_match_id: record.verifiedMatchId,
    completion_hash: record.completionHash,
    result: record.result,
    final_score: record.finalScore,
    opponent_score: record.opponentScore,
    point_diff: record.pointDiff,
    won: record.won,
    moves_used: record.movesUsed,
    hands_played: record.handsPlayed,
  };
}

export function normalizeDailyFritzSetGameNumber(value: unknown): DailyFritzSetGameNumber | null {
  return value === 1 || value === 2 || value === 3 ? value : null;
}

export function normalizeDailyFritzSetGameResult(value: unknown): DailyFritzSetGameResult | null {
  if (!value || typeof value !== 'object') return null;
  const rec = value as Record<string, unknown>;
  const gameNumber = normalizeDailyFritzSetGameNumber(Number(rec.gameNumber));
  const seed = typeof rec.seed === 'string' ? rec.seed.trim() : '';
  const playerScore = Number(rec.playerScore);
  const fritzScore = Number(rec.fritzScore);
  const pointDiff = Number(rec.pointDiff);
  const completedAt = typeof rec.completedAt === 'string' ? rec.completedAt : '';
  if (
    !gameNumber ||
    !seed ||
    typeof rec.playerWon !== 'boolean' ||
    !Number.isFinite(playerScore) ||
    !Number.isFinite(fritzScore) ||
    !Number.isFinite(pointDiff) ||
    !completedAt
  ) {
    return null;
  }
  const movesUsed = rec.movesUsed == null ? undefined : Number(rec.movesUsed);
  const handsPlayed = rec.handsPlayed == null ? undefined : Number(rec.handsPlayed);
  const safeMovesUsed = movesUsed == null || !Number.isFinite(movesUsed) ? undefined : Math.round(movesUsed);
  const safeHandsPlayed = handsPlayed == null || !Number.isFinite(handsPlayed) ? undefined : Math.round(handsPlayed);
  const skunk = rec.skunk === true;
  const skunkByRaw = rec.skunkBy ?? rec.skunk_by;
  const skunkBy = skunkByRaw === 'player' || skunkByRaw === 'fritz' ? skunkByRaw : undefined;
  return {
    gameNumber,
    seed,
    playerWon: rec.playerWon,
    playerScore: Math.round(playerScore),
    fritzScore: Math.round(fritzScore),
    pointDiff: Math.round(pointDiff),
    ...(safeMovesUsed != null ? { movesUsed: safeMovesUsed } : {}),
    ...(safeHandsPlayed != null ? { handsPlayed: safeHandsPlayed } : {}),
    completedAt,
    ...(skunk ? { skunk: true } : {}),
    ...(skunkBy ? { skunkBy } : {}),
  };
}

export function normalizeDailyFritzSetResult(value: unknown): DailyFritzSetResult | null {
  if (!value || typeof value !== 'object') return null;
  const rec = value as Record<string, unknown>;
  if (rec.version !== 2 || rec.format !== 'best_of_3' || !Array.isArray(rec.games)) return null;
  const games = rec.games
    .map((game) => normalizeDailyFritzSetGameResult(game))
    .filter((game): game is DailyFritzSetGameResult => Boolean(game))
    .sort((a, b) => a.gameNumber - b.gameNumber);
  if (games.length !== rec.games.length || games.length > 3) return null;
  for (let index = 0; index < games.length; index += 1) {
    if (games[index].gameNumber !== index + 1) return null;
  }
  const totalPointDiff = games.reduce((sum, game) => sum + game.pointDiff, 0);
  const skunkFields = normalizeDailyFritzSetSkunkFields(games, rec);
  return {
    version: 2,
    format: 'best_of_3',
    totalPointDiff,
    games,
    ...skunkFields,
  };
}

export function getDailyFritzSetPointDiff(setResult: DailyFritzSetResult | null): number | null {
  if (!setResult || setResult.version !== 2 || setResult.format !== 'best_of_3') return null;
  if (Number.isFinite(setResult.totalPointDiff)) return Math.round(setResult.totalPointDiff);
  if (setResult.games.length === 0) return 0;
  return Math.round(
    setResult.games.reduce(
      (sum, game) => sum + (Number.isFinite(game.pointDiff) ? Number(game.pointDiff) : Number(game.playerScore) - Number(game.fritzScore)),
      0,
    ),
  );
}

export function getCurrentDailyFritzGameNumber(result: Record<string, unknown> | null): DailyFritzSetGameNumber {
  const setResult = normalizeDailyFritzSetResult(result);
  if (!setResult || setResult.setWinner) return 1;
  return Math.min(setResult.games.length + 1, 3) as DailyFritzSetGameNumber;
}

export function getDailyFritzHandForGame(
  run: DailyFritzRunRecord,
  gameNumber: DailyFritzSetGameNumber,
  handIndex: number,
): DailyFritzHandDeal {
  // Game 1 hands 0..N-1 were snapshotted at run creation. Prefer that snapshot so
  // verification stays stable if generation code later changes.
  if (gameNumber === 1 && handIndex >= 0 && handIndex < run.handDeals.length) {
    return run.handDeals[handIndex]!;
  }
  return generateSingleDailyFritzGameHand(run.runDate, gameNumber, handIndex, run.dealSize as 7 | 14);
}

/** Stable fingerprint for resume/session binding to a specific published run. */
export function buildDailyFritzRunFingerprint(run: Pick<
  DailyFritzRunRecord,
  'runDate' | 'seed' | 'fritzTier' | 'dealSize' | 'winningScore' | 'status' | 'generatedAt' | 'handDeals'
>): string {
  return createHash('sha256')
    .update(JSON.stringify({
      runDate: run.runDate,
      seed: run.seed,
      fritzTier: run.fritzTier,
      dealSize: run.dealSize,
      winningScore: run.winningScore,
      status: run.status,
      generatedAt: run.generatedAt,
      handDeals: run.handDeals,
    }))
    .digest('hex')
    .slice(0, 32);
}

export function isMissingDailyFritzTable(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    message.includes('daily_fritz_') &&
    (message.includes('does not exist') ||
      message.includes('pgrst205') ||
      message.includes('schema cache') ||
      message.includes('could not find the table'))
  );
}

export async function getDailyFritzRun(runDate: string): Promise<DailyFritzRunRecord | null> {
  if (isDailyFritzMemoryStoreEnabled()) {
    const record = memoryGetRun(runDate);
    if (record) dailyFritzRunCache.set(runDate, record);
    return record;
  }
  const cached = dailyFritzRunCache.get(runDate);
  if (cached) return cached;
  const rows = await supabaseFetch<DailyFritzRunRow[]>(
    `/rest/v1/daily_fritz_runs?select=run_date,seed,fritz_tier,deal_size,winning_score,status,hand_deals,generated_at,invalidated_at,metadata&run_date=eq.${encodeURIComponent(runDate)}&limit=1`,
    { method: 'GET' },
  );
  const record = rows[0] ? toDailyFritzRunRecord(rows[0]) : null;
  if (record) dailyFritzRunCache.set(runDate, record);
  return record;
}

/** Read-only: the most recent stored run dates and seeds, for the boot-time seed consistency check. */
export async function listRecentDailyFritzRunSeeds(limit = 60): Promise<Array<{ runDate: string; seed: string }>> {
  if (isDailyFritzMemoryStoreEnabled()) return [];
  const rows = await supabaseFetch<Array<{ run_date: string; seed: string }>>(
    `/rest/v1/daily_fritz_runs?select=run_date,seed&order=run_date.desc&limit=${Math.max(1, Math.min(200, Math.floor(limit)))}`,
    { method: 'GET' },
  );
  return rows.map((row) => ({ runDate: row.run_date, seed: row.seed }));
}

export async function getDailyFritzRunSummary(runDate: string): Promise<DailyFritzRunSummary | null> {
  if (isDailyFritzMemoryStoreEnabled()) {
    const cached = memoryGetRun(runDate);
    if (!cached) return null;
    return {
      runDate: cached.runDate,
      fritzTier: cached.fritzTier,
      dealSize: cached.dealSize,
      winningScore: cached.winningScore,
      status: cached.status,
    };
  }
  const cached = dailyFritzRunCache.get(runDate);
  if (cached) {
    return {
      runDate: cached.runDate,
      fritzTier: cached.fritzTier,
      dealSize: cached.dealSize,
      winningScore: cached.winningScore,
      status: cached.status,
    };
  }
  const rows = await supabaseFetch<Array<{
    run_date: string;
    fritz_tier: DailyFritzTier;
    deal_size: number;
    winning_score: number;
    status: DailyFritzRunStatus;
  }>>(
    `/rest/v1/daily_fritz_runs?select=run_date,fritz_tier,deal_size,winning_score,status&run_date=eq.${encodeURIComponent(runDate)}&limit=1`,
    { method: 'GET' },
  );
  const row = rows[0];
  if (!row) return null;
  const dealSize = row.deal_size === 7 || row.deal_size === 14 ? row.deal_size : null;
  if (!dealSize) return null;
  return {
    runDate: row.run_date,
    fritzTier: row.fritz_tier,
    dealSize,
    winningScore: row.winning_score,
    status: row.status,
  };
}

export async function upsertDailyFritzRun(record: DailyFritzRunRecord): Promise<DailyFritzRunRecord> {
  if (isDailyFritzMemoryStoreEnabled()) {
    const saved = memoryUpsertRun(record);
    dailyFritzRunCache.set(saved.runDate, saved);
    return saved;
  }
  const rows = await supabaseFetch<DailyFritzRunRow[]>(
    '/rest/v1/daily_fritz_runs?on_conflict=run_date',
    {
      method: 'POST',
      headers: {
        Prefer: 'return=representation,resolution=merge-duplicates',
      },
      body: JSON.stringify([toDailyFritzRunRow(record)]),
    },
  );
  const saved = rows[0] ? toDailyFritzRunRecord(rows[0]) : null;
  if (!saved) throw new Error('Failed to persist daily Fritz run.');
  dailyFritzRunCache.set(saved.runDate, saved);
  return saved;
}

/**
 * Saves a generated run only if the date has none yet, and returns the row
 * that is actually stored. Concurrent first-of-day requests each generate the
 * run; a merge-duplicates upsert let every one of them overwrite
 * `generated_at`, which feeds the run fingerprint in the start command's
 * request digest, so one player's simultaneous starts could disagree and get
 * 409 operation_id_reused. The first saved run now wins and every caller sees
 * it. Admin regeneration keeps `upsertDailyFritzRun`, which overwrites on
 * purpose.
 */
export async function insertDailyFritzRunIfAbsent(record: DailyFritzRunRecord): Promise<DailyFritzRunRecord> {
  if (isDailyFritzMemoryStoreEnabled()) {
    const existing = memoryGetRun(record.runDate);
    if (existing) {
      dailyFritzRunCache.set(existing.runDate, existing);
      return existing;
    }
    return upsertDailyFritzRun(record);
  }
  const rows = await supabaseFetch<DailyFritzRunRow[]>(
    '/rest/v1/daily_fritz_runs?on_conflict=run_date',
    {
      method: 'POST',
      headers: {
        Prefer: 'return=representation,resolution=ignore-duplicates',
      },
      body: JSON.stringify([toDailyFritzRunRow(record)]),
    },
  );
  const inserted = rows[0] ? toDailyFritzRunRecord(rows[0]) : null;
  if (inserted) {
    dailyFritzRunCache.set(inserted.runDate, inserted);
    return inserted;
  }
  // Another request saved the date first: return its row, not ours.
  dailyFritzRunCache.delete(record.runDate);
  const stored = await getDailyFritzRun(record.runDate);
  if (!stored) throw new Error('Failed to persist daily Fritz run.');
  return stored;
}

export async function ensureDailyFritzRunForDate(
  runDate: string,
  options?: { fritzTier?: DailyFritzTier; dealSize?: 7 | 14; winningScore?: number },
  diagnostics?: {
    requestId?: string;
    log: (label: string, ms: number, extra?: Record<string, unknown>) => void;
  },
): Promise<DailyFritzRunRecord | null> {
  try {
    const existingStartedAt = Date.now();
    const existing = await getDailyFritzRun(runDate);
    diagnostics?.log('ensure:getDailyFritzRun', Date.now() - existingStartedAt, {
      cacheHit: Boolean(existing),
      requestId: diagnostics.requestId,
      runDate,
    });
    if (existing) return existing;

    const generateStartedAt = Date.now();
    const generated = generateDailyFritzRun(
      runDate,
      options?.fritzTier ?? 'elite',
      options?.dealSize ?? 7,
      options?.winningScore ?? 60,
    );
    diagnostics?.log('ensure:generateDailyFritzRun', Date.now() - generateStartedAt, {
      requestId: diagnostics?.requestId,
      runDate,
      dealSize: generated.dealSize,
      winningScore: generated.winningScore,
      handCount: generated.handDeals.length,
    });

    const upsertStartedAt = Date.now();
    const saved = await insertDailyFritzRunIfAbsent({
      runDate: generated.runDate,
      seed: generated.seed,
      fritzTier: generated.fritzTier,
      dealSize: generated.dealSize,
      winningScore: generated.winningScore,
      status: generated.status,
      handDeals: generated.handDeals,
      generatedAt: generated.generatedAt,
      invalidatedAt: generated.invalidatedAt,
      metadata: generated.metadata,
    });
    diagnostics?.log('ensure:upsertDailyFritzRun', Date.now() - upsertStartedAt, {
      requestId: diagnostics?.requestId,
      runDate,
      persisted: Boolean(saved),
    });
    return saved;
  } catch (error) {
    if (isMissingDailyFritzTable(error)) {
      console.warn('[daily-fritz] table missing; apply supabase/daily_fritz.sql');
      return null;
    }
    throw error;
  }
}
export async function getDailyFritzAttempt(runDate: string, userId: string): Promise<DailyFritzAttemptRecord | null> {
  if (isDailyFritzMemoryStoreEnabled()) return memoryGetAttempt(runDate, userId);
  const rows = await guestOriginFetch<DailyFritzAttemptRow[]>(
      () => `/rest/v1/daily_fritz_attempts?select=${getDailyFritzAttemptSelect()}&run_date=eq.${encodeURIComponent(runDate)}&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
    { method: 'GET' },
  );
  return rows[0] ? toDailyFritzAttemptRecord(rows[0]) : null;
}

export async function getDailyFritzAttemptById(
  attemptId: string,
  userId: string,
): Promise<DailyFritzAttemptRecord | null> {
  if (isDailyFritzMemoryStoreEnabled()) return memoryGetAttemptById(attemptId, userId);
  const rows = await guestOriginFetch<DailyFritzAttemptRow[]>(
      () => `/rest/v1/daily_fritz_attempts?select=${getDailyFritzAttemptSelect()}&id=eq.${encodeURIComponent(attemptId)}&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
    { method: 'GET' },
  );
  return rows[0] ? toDailyFritzAttemptRecord(rows[0]) : null;
}

export async function upsertDailyFritzAttempt(record: DailyFritzAttemptRecord): Promise<DailyFritzAttemptRecord> {
  if (isDailyFritzMemoryStoreEnabled()) return memoryUpsertAttempt(record);
  const rows = await supabaseFetch<DailyFritzAttemptRow[]>(
    '/rest/v1/daily_fritz_attempts?on_conflict=id',
    {
      method: 'POST',
      headers: {
        Prefer: 'return=representation,resolution=merge-duplicates',
      },
      body: JSON.stringify([toDailyFritzAttemptRow(record)]),
    },
  );
  const saved = rows[0] ? toDailyFritzAttemptRecord(rows[0]) : null;
  if (!saved) throw new Error('Failed to persist daily Fritz attempt.');
  invalidateDailyFritzLeaderboard(saved.runDate);
  return saved;
}

export async function createDailyFritzAttempt(runDate: string, userId: string): Promise<DailyFritzAttemptRecord> {
  if (isDailyFritzMemoryStoreEnabled()) return memoryCreateAttempt(runDate, userId);
  const rows = await supabaseFetch<DailyFritzAttemptRow[]>(
    '/rest/v1/daily_fritz_attempts',
    {
      method: 'POST',
      headers: {
        Prefer: 'return=representation',
      },
      body: JSON.stringify([{
        run_date: runDate,
        user_id: userId,
        status: 'started',
        current_hand_index: 0,
      }]),
    },
  );
  const saved = rows[0] ? toDailyFritzAttemptRecord(rows[0]) : null;
  if (!saved) throw new Error('Failed to create daily Fritz attempt.');
  invalidateDailyFritzLeaderboard(saved.runDate);
  return saved;
}

// Defensive cap: prevents unbounded scans if a day accumulates many completions.
// Leaderboard only displays top N anyway; 2000 entries covers any realistic beta volume.
const LEADERBOARD_ATTEMPT_CAP = 2_000;

export async function listDailyFritzAttemptsForDate(runDate: string): Promise<DailyFritzAttemptRecord[]> {
  if (isDailyFritzMemoryStoreEnabled()) return memoryListAttemptsForDate(runDate);
  const rows = await guestOriginFetch<DailyFritzAttemptRow[]>(
      () => `/rest/v1/daily_fritz_attempts?select=${getDailyFritzAttemptSelect()}&run_date=eq.${encodeURIComponent(runDate)}${excludeGuestOrigin()}&status=eq.completed&order=completed_at.asc,id.asc&limit=${LEADERBOARD_ATTEMPT_CAP}`,
    { method: 'GET', circuitBreakable: true },
  );
  return rows.map(toDailyFritzAttemptRecord);
}

/**
 * A bounded, lightweight keyset page. Do not read full result JSON here:
 * incomplete runs can contain large checkpoints/authority ledgers. Classify
 * in JS using the real normalizer, not a competing database winner predicate.
 * The caller advances afterId so old incomplete/corrupt rows cannot starve
 * completions. Revisit after wrap: an incomplete run may subsequently finish.
 */
export async function listStrandedDailyFritzAttempts(
  startedBeforeIso: string,
  limit = 100,
  afterId?: string,
): Promise<DailyFritzRecoveryCandidate[]> {
  if (isDailyFritzMemoryStoreEnabled()) return memoryListStrandedAttempts(startedBeforeIso, limit, afterId)
    .map((attempt) => ({ id: attempt.id, userId: attempt.userId, runDate: attempt.runDate, startedAt: attempt.startedAt, result: projectDailyFritzRecoveryResult(attempt.result) }));
  const bounded = Math.max(1, Math.min(500, Math.floor(limit)));
  const select = ['id', 'user_id', 'run_date', 'started_at', ...DAILY_FRITZ_RECOVERY_RESULT_FIELDS.map((key) => `${key}:result->${key}`)].join(',');
  const rows = await guestOriginFetch<Array<{ id: string; user_id: string; run_date: string; started_at: string } & Record<string, unknown>>>(
      () => `/rest/v1/daily_fritz_attempts?select=${select}&status=eq.started&started_at=lt.${encodeURIComponent(startedBeforeIso)}&order=id.asc&limit=${bounded}${afterId ? `&id=gt.${encodeURIComponent(afterId)}` : ''}`,
    { method: 'GET', circuitBreakable: true },
  );
  return rows.map((row) => ({ id: row.id, userId: row.user_id, runDate: row.run_date, startedAt: row.started_at, result: projectDailyFritzRecoveryResult(row) }));
}

export async function listDailyFritzAttemptsForUser(userId: string, limit = 10): Promise<DailyFritzAttemptRecord[]> {
  const bounded = Math.max(1, Math.min(30, Math.floor(limit)));
  if (isDailyFritzMemoryStoreEnabled()) return memoryListAttemptsForUser(userId, bounded);
  const rows = await guestOriginFetch<DailyFritzAttemptRow[]>(
      () => `/rest/v1/daily_fritz_attempts?select=${getDailyFritzAttemptSelect()}&user_id=eq.${encodeURIComponent(userId)}&status=eq.completed&order=run_date.desc,completed_at.desc&limit=${bounded}`,
    { method: 'GET' },
  );
  return rows.map(toDailyFritzAttemptRecord);
}

/**
 * How many completed Daily Fritz sets this player has, counted up to `limit` (the newcomer ramp only needs to know whether it is
 * below 3, so it never reads more than `limit` rows and never reads their results).
 */
export async function countCompletedDailyFritzSetsForUser(userId: string, limit = 3): Promise<number> {
  const bounded = Math.max(1, Math.min(30, Math.floor(limit)));
  if (isDailyFritzMemoryStoreEnabled()) return (await memoryListAttemptsForUser(userId, bounded)).length;
  const rows = await guestOriginFetch<Array<{ id: string }>>(
      () => `/rest/v1/daily_fritz_attempts?select=id&user_id=eq.${encodeURIComponent(userId)}${excludeGuestOrigin()}&status=eq.completed&limit=${bounded}`,
    { method: 'GET' },
  );
  return Array.isArray(rows) ? rows.length : 0;
}

/**
 * How many distinct days this player has a completed, VERIFIED Daily Fritz set, counted up to `limit` (ghost unlock progress). Unlike
 * countCompletedDailyFritzSetsForUser it never counts `legacy_unverified`, rejected, abandoned or in-progress attempts, and it counts a
 * run_date once however many attempt rows exist for it. Reads at most 4x `limit` rows (id-free, no results). Fails closed: a row with no
 * verification_status is not counted.
 */
export async function countVerifiedDailyFritzSetDaysForUser(userId: string, limit = 5): Promise<number> {
  const bounded = Math.max(1, Math.min(30, Math.floor(limit)));
  if (isDailyFritzMemoryStoreEnabled()) {
    const rows = await memoryListAttemptsForUser(userId, 30);
    const days = new Set(
      rows.filter((r) => r.status === 'completed' && r.result?.verification_status === 'verified').map((r) => r.runDate),
    );
    return Math.min(bounded, days.size);
  }
  const rows = await guestOriginFetch<Array<{ run_date: string }>>(
      () => `/rest/v1/daily_fritz_attempts?select=run_date&user_id=eq.${encodeURIComponent(userId)}${excludeGuestOrigin()}&status=eq.completed&result->>verification_status=eq.verified&order=run_date.desc&limit=${Math.min(30, bounded * 4)}`,
    { method: 'GET' },
  );
  if (!Array.isArray(rows)) return 0;
  return Math.min(bounded, new Set(rows.map((r) => r.run_date).filter((d) => typeof d === 'string' && d)).size);
}

/** Ids per request: each id costs about 45 characters of URL, and a request line over roughly 16 kB is refused by HTTP layers (about 350 ids). */
const PROFILE_NAME_IDS_PER_REQUEST = 100;

export async function fetchProfileNames(userIds: string[]): Promise<Map<string, string>> {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  const out = new Map<string, string>();
  if (uniqueIds.length === 0) return out;
  const chunks: string[][] = [];
  for (let i = 0; i < uniqueIds.length; i += PROFILE_NAME_IDS_PER_REQUEST) chunks.push(uniqueIds.slice(i, i + PROFILE_NAME_IDS_PER_REQUEST));
  const results = await Promise.all(chunks.map((chunk) => {
    const idClause = chunk.map((id) => `"${id}"`).join(',');
    return supabaseFetch<Array<{ id: string; username: string | null }>>(
      `/rest/v1/profiles?select=id,username&id=in.(${encodeURIComponent(idClause)})`,
      { method: 'GET', circuitBreakable: true },
    );
  }));
  for (const rows of results) {
    for (const row of rows) {
      const username = typeof row.username === 'string' && row.username.trim()
        ? row.username.trim()
        : `user_${row.id.slice(0, 8)}`;
      out.set(row.id, username);
    }
  }
  return out;
}

interface LeaderboardCacheEntry {
  expiresAt: number;
  data: Array<DailyFritzLeaderboardEntry & { rank: number; userId: string }>;
  rankingVersion: DailyFritzRankingVersion;
}

const leaderboardCache = new Map<string, LeaderboardCacheEntry>();
const LEADERBOARD_TTL_MS = 30_000;

/**
 * Drop a run date's cached leaderboard. Called on every attempt write so a
 * player who just finished sees their own rank immediately rather than waiting
 * out the TTL. The TTL then only covers races between concurrent readers.
 */
export function invalidateDailyFritzLeaderboard(runDate: string): void {
  leaderboardCache.delete(runDate);
}

/** Keep the map from growing one permanent entry per calendar day. */
function pruneLeaderboardCache(now: number): void {
  for (const [key, entry] of leaderboardCache) {
    if (entry.expiresAt <= now) leaderboardCache.delete(key);
  }
}

export async function buildDailyFritzLeaderboard(
  runDate: string,
): Promise<Array<DailyFritzLeaderboardEntry & { rank: number; userId: string }>> {
  return (await buildDailyFritzLeaderboardWithVersion(runDate)).rows;
}

/** The board and the ordering version it was ranked with (what the leaderboard screen explains to the player). */
export async function buildDailyFritzLeaderboardWithVersion(
  runDate: string,
): Promise<{ rows: Array<DailyFritzLeaderboardEntry & { rank: number; userId: string }>; rankingVersion: DailyFritzRankingVersion }> {
  const now = Date.now();
  const cached = leaderboardCache.get(runDate);
  if (cached && cached.expiresAt > now) {
    return { rows: cached.data, rankingVersion: cached.rankingVersion };
  }
  pruneLeaderboardCache(now);

  const attempts = await removeGuests(await listDailyFritzAttemptsForDate(runDate), (attempt) => attempt.userId);
  const names = await fetchProfileNames(attempts.map((attempt) => attempt.userId));
  // Each attempt pinned the challenge's ranking version when it started, so a day is always ranked the way it was published.
  const rankingVersion = resolveDailyFritzLeaderboardRankingVersion(attempts.map((attempt) => attempt.rankingVersion));
  const sorted = sortDailyFritzLeaderboard(
    attempts
      .filter(isDailyFritzAttemptLeaderboardEligible)
      .map((attempt) => {
        const setResult = normalizeDailyFritzSetResult(attempt.result);
        const pointDiff = getDailyFritzSetPointDiff(setResult) ?? attempt.pointDiff;
        if (
          typeof attempt.won !== 'boolean' ||
          typeof attempt.finalScore !== 'number' ||
          typeof attempt.opponentScore !== 'number' ||
          typeof pointDiff !== 'number' ||
          typeof attempt.movesUsed !== 'number' ||
          typeof attempt.completedAt !== 'string'
        ) {
          return null;
        }
        const publishedScore = setResult
          ? getDailyFritzPublishedSetScore(setResult)
          : { finalScore: attempt.finalScore, opponentScore: attempt.opponentScore };
        return {
          userId: attempt.userId,
          username: names.get(attempt.userId) ?? `user_${attempt.userId.slice(0, 8)}`,
          won: attempt.won,
          finalScore: publishedScore.finalScore,
          opponentScore: publishedScore.opponentScore,
          pointDiff,
          movesUsed: attempt.movesUsed,
          completedAt: attempt.completedAt,
          ...(setResult
            ? {
                skunkWinRank: getDailyFritzSkunkWinRank(setResult),
                skunkLossRank: getDailyFritzSkunkLossRank(setResult),
              }
            : {}),
          ...(setResult?.games.length
            ? {
                games: setResult.games.map((game) => ({
                  gameNumber: game.gameNumber,
                  playerScore: game.playerScore,
                  fritzScore: game.fritzScore,
                  playerWon: game.playerWon,
                  pointDiff: game.pointDiff,
                  ...(game.skunk ? { skunk: true } : {}),
                  ...(game.skunkBy ? { skunkBy: game.skunkBy } : {}),
                })),
              }
            : {}),
        };
      })
      .filter((attempt): attempt is DailyFritzLeaderboardEntry & { userId: string } => Boolean(attempt)),
    rankingVersion,
  );
  const result = sorted.map((entry, index) => ({ ...entry, rank: index + 1 }));
  leaderboardCache.set(runDate, {
    expiresAt: Date.now() + LEADERBOARD_TTL_MS,
    data: result,
    rankingVersion,
  });
  return { rows: result, rankingVersion };
}

export function isDailyFritzAttemptLeaderboardEligible(
  attempt: Pick<DailyFritzAttemptRecord, 'status' | 'result' | 'guestOrigin'> & { challengeId?: string | null },
): boolean {
  if (attempt.guestOrigin) return false;
  // A newcomer warm-up set is a completed set (it counts for streaks and history) but is played against a gentler Fritz than
  // the day's, so it is not comparable with the ranked board. It is excluded here and nowhere else; ranking math is untouched.
  if (isDailyFritzNewcomerAttempt({ challengeId: attempt.challengeId ?? null })) return false;
  const protocol = Number(attempt.result?.verification_protocol_version);
  if (attempt.status !== 'completed') return false;
  if (protocol !== 1 && protocol !== 2) return false;
  // Soft flag, not a gate. An unverified run is still saved, completed and
  // shown to its own player (history, personal stats); it is only withheld
  // from the public ranked board, where an unverified score would sit
  // alongside verified ones with no way to tell them apart. Nothing on the
  // play or save path may consult this predicate — see PR #58, which removed
  // the hard gates that trapped players mid-set.
  if (getDailyFritzVerificationStatus(attempt.result) !== 'verified') return false;
  // The ledger, not the label, is the durable fact. Production carries at least
  // one attempt (2026-08-21) whose unverified_hands is populated while
  // verification_status reads 'in_progress', so a run that recorded a hand
  // without a receipt must stay unranked however its status later drifted.
  const unverifiedHands = attempt.result?.unverified_hands;
  return !Array.isArray(unverifiedHands) || unverifiedHands.length === 0;
}
/**
 * Streak eligibility (DF-G2). A completed run counts toward the daily streak
 * unless a hand advanced without a verification receipt — a `rejected` run, or
 * one whose `unverified_hands` is populated, is not the honest completion the
 * streak is meant to reward.
 *
 * Deliberately weaker than `isDailyFritzAttemptLeaderboardEligible`: it does NOT
 * require a modern `verification_protocol_version`. Pre-protocol
 * (`legacy_unverified`) completions are genuine finishes from before the
 * verifier existed — applying the leaderboard predicate here would retroactively
 * zero real players' streaks.
 */
export function isDailyFritzAttemptStreakEligible(
  attempt: Pick<DailyFritzAttemptRecord, 'status' | 'result' | 'guestOrigin'>,
): boolean {
  if (attempt.guestOrigin || attempt.status !== 'completed') return false;
  if (getDailyFritzVerificationStatus(attempt.result) === 'rejected') return false;
  const unverifiedHands = attempt.result?.unverified_hands;
  return !Array.isArray(unverifiedHands) || unverifiedHands.length === 0;
}

/** PostgREST `max-rows` guard for the streak date window (one row per day in practice). */
const DAILY_FRITZ_STREAK_ROW_LIMIT = 1000;

/**
 * E3: the streak needs two fields of `result` (see
 * isDailyFritzAttemptStreakEligible), not the whole column (~9 KB a row, so
 * ~800 KB for 90 rows on every /today). Postgres extracts them server-side.
 */
export const DAILY_FRITZ_STREAK_SELECT =
  'run_date,status,verification_status:result->verification_status,unverified_hands:result->unverified_hands';

type DailyFritzStreakRow = {
  run_date: string;
  status: DailyFritzAttemptStatus;
  verification_status?: unknown;
  unverified_hands?: unknown;
};

export async function getDailyFritzStreak(userId: string, todayRunDate: string): Promise<number> {
  if (isDailyFritzMemoryStoreEnabled()) return 0;
  // A streak is a run of consecutive days ending today (or yesterday while today is unfinished), so only the most recent
  // rows can ever contribute — the first gap terminates the count. 365 rows were
  // fetched per /today request to compute one integer.
  const rows = await guestOriginFetch<DailyFritzStreakRow[]>(
      () => `/rest/v1/daily_fritz_attempts?select=${DAILY_FRITZ_STREAK_SELECT}&user_id=eq.${encodeURIComponent(userId)}${excludeGuestOrigin()}&status=eq.completed&run_date=gte.${streakWindowStartKey(todayRunDate)}&order=run_date.desc&limit=${DAILY_FRITZ_STREAK_ROW_LIMIT}`,
    { method: 'GET' },
  );
  const dates = rows
    .filter((row) =>
      isDailyFritzAttemptStreakEligible({
        status: row.status,
        // A null `result` projects both fields to null, which the check
        // treats exactly like a null `result` (legacy_unverified, no hands).
        result: { verification_status: row.verification_status, unverified_hands: row.unverified_hands },
      }),
    )
    .map((row) => row.run_date);
  // Today's set is still open until it is completed, so an unfinished today must
  // not zero a streak that is still alive: anchor on yesterday in that case (the
  // same rule Home and /stats use, via the shared computeStreak). A missed
  // yesterday still resets to 0.
  return computeStreak(dates, todayRunDate).current;
}
