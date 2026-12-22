/**
 * Durable live room snapshots (Supabase `room_live_sessions`).
 *
 * `game_state` is the authoritative in-memory `GameState` as held on the server
 * (`room.state`) — NOT the masked payload sent to clients. That includes:
 * - `boneyard`: full ordered draw pile (top-of-pile = index 0 for drawOne)
 * - `deadTiles`: protected boneyard tail
 * - `players[seatId].hand`: every seat's full hand
 *
 * Hand masking for clients remains in `maskStateForRecipient` at broadcast time.
 */
import type { Config, GameState, Tile } from '../game/types';
import type { GhostMoveLogEntry } from '../ghost/service';
import type { Room, LeadTracker } from '../rooms';
import { deleteRoom, peekRoom } from '../rooms';
import type { RoomMatchEvent } from '../roomEvents';
import * as Sentry from '@sentry/node';
import { supabaseFetch } from '../supabaseUtils';
import { childLogger } from '../logger';
import { clearAlert, shouldSendAlert } from '../scheduledTournament/tournamentAlerts';
import { applyLiveSessionRow } from './applyLiveSessionRoom';
import { roomKind } from './roomKind';
import { isForfeitReason, roomOwesTerminalCompletion, type ForfeitReason } from './terminalCompletion';

const log = childLogger('room-live-persistence');
import {
  captureRoomDurabilityFence,
  getRoomDurabilityState,
  isRoomDurablyRecoverable,
  markRoomDurabilityPending,
  markRoomDurabilityPersistFailure,
  markRoomDurabilityPersistSuccess,
  type RoomDurabilityFence,
} from './roomDurability';
import {
  hydrateGameActionReceiptsForRoom,
  snapshotGameActionReceiptsForRoom,
  type PersistedGameActionReceipt,
} from './gameActionIdempotency';
import { emitMpAuthorityFunnel, emitMpAuthorityHydrationResult } from './mpAuthorityTelemetry';
import {
  cancelAllLiveSaveRetries,
  cancelLiveSaveRetry,
  isLiveRoomDisposed,
  noteLiveSaveSuccess,
  scheduleLiveSaveRetry,
} from './liveSaveRetry';
import { loadRoomCommandReceiptsForRoom } from './roomCommandReceiptStore';

const LIVE_PERSIST_DEBOUNCE_MS = 75;
export const DEFAULT_SHUTDOWN_FLUSH_TIMEOUT_MS = 10_000;

let persistenceShuttingDown = false;
const inFlightPersistByRoomCode = new Map<string, Promise<boolean>>();
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type RoomLiveSessionStatus = 'lobby' | 'playing' | 'hand_over' | 'game_over' | 'abandoned';
export type RoomLiveSessionSourceType = 'private' | 'matchmaking' | 'tournament';

export type LiveRosterEntry = {
  seatId: string;
  userId: string | null;
  username: string;
};

export type CompletionRecoveryState = {
  attempts: number;
  lastAttemptAt: string;
  lastError: string;
  quarantinedAt?: string;
  /** Infrastructure failures (outage/5xx/timeouts). Never counted toward the quarantine ceiling. */
  transientFailures?: number;
};

export type PersistedRoomShell = {
  config: Partial<Config>;
  asyncStateVersion: number;
  durabilityCommit: RoomDurabilityFence | null;
  nextHandReady: string[];
  rematchReady: string[];
  matchStartReady: string[];
  lastHandEndedNotifiedHand: number | null;
  lastHandEndedAtMs: number | null;
  lastBroadcastScores: Record<string, number>;
  ghostMoveLogs: Record<string, GhostMoveLogEntry[]>;
  ghostTurnIndex: number;
  matchLogged: boolean;
  leadTracker: LeadTracker | null;
  abandonedAt?: string;
  abandonedByUserId?: string | null;
  abandonedWinnerUserId?: string | null;
  abandonedReason?: 'forfeit' | 'abandon';
  abandonedForfeitReason?: ForfeitReason;
  /**
   * Terminal completion (match record / ranked rows) is owed and not yet logged.
   * Written on every snapshot; the restart sweep keys on it. Absent on rows written
   * by older servers (the sweep also recognizes unlogged `game_over` rows).
   */
  completionPending?: boolean;
  /** Restart-sweep bookkeeping; a quarantined row is excluded and never auto-deleted. */
  completionRecovery?: CompletionRecoveryState;
  scheduledTournamentBotTier?: 'standard' | 'elite' | 'master';
  /** Durable game:action receipts for restart-safe idempotency replay. */
  actionReceipts?: PersistedGameActionReceipt[];
  /**
   * 'entries': `events` and `ghostMoveLogs` are not in this row; they live in
   * room_live_session_entries, and these counts say how many entries of each
   * belong to this snapshot (S1, LIVE_SESSION_LOG_ENTRIES).
   */
  logStorage?: 'entries';
  eventCount?: number;
  ghostMoveLogCounts?: Record<string, number>;
  /**
   * Unique, increasing id of the server process that wrote this snapshot (next_room_writer_epoch()). The database
   * refuses a snapshot whose epoch is lower than the stored one, so an older process cannot overwrite a newer one
   * even at an equal sequence tuple (2026-10-16_room_live_session_generation_fence.sql). Absent on legacy rows = 0.
   */
  writerEpoch?: number;
};

export type RoomLiveSessionRow = {
  room_code: string;
  match_id: string;
  status: RoomLiveSessionStatus;
  source_type: RoomLiveSessionSourceType;
  game_state: GameState | null;
  game_state_sequence: number;
  room_shell: PersistedRoomShell;
  engine_seat_ids: string[];
  roster: LiveRosterEntry[];
  event_log_version: number;
  last_event_sequence: number;
  events: RoomMatchEvent[];
  participant_user_ids: string[];
  matchmaking_match_id: string | null;
  scheduled_tournament_id: string | null;
  scheduled_tournament_match_id: string | null;
  started_at: string | null;
  updated_at: string;
  created_at: string;
};

export type RoomHydrateResult = {
  room: Room;
  restoredRoster: LiveRosterEntry[];
  source: 'memory' | 'database';
};

export type ActiveRoomHydrationResult =
  | { kind: 'already_in_memory'; room: Room; restoredRoster: []; durabilityRecoverable: boolean }
  | { kind: 'hydrated'; room: Room; restoredRoster: LiveRosterEntry[]; durabilityRecoverable: true }
  | { kind: 'not_found' }
  | { kind: 'shell_only' }
  | { kind: 'snapshot_freshness_unknown'; error: string }
  | { kind: 'snapshot_stale'; error: string }
  | { kind: 'snapshot_invalid'; error: string }
  | { kind: 'persistence_unavailable'; error: string }
  /**
   * The stored session belongs to another scheduled-tournament match than the
   * one being restored (only with `expectedTournamentMatchId`). Nothing is
   * published or written.
   */
  | { kind: 'foreign_tournament_session'; error: 'tournament_room_session_mismatch'; storedMatchId: string };

export type EnsureRoomHydratedOptions = {
  /**
   * Restore for this scheduled-tournament match only: a stored session that
   * names a different `scheduled_tournament_match_id` is refused before any
   * room is created, so it is never visible in the room map. A session that
   * names no match is validated as before (the caller checks the room).
   */
  expectedTournamentMatchId?: string;
};

const flushTimersByRoomCode = new Map<string, ReturnType<typeof setTimeout>>();
const pendingPersistByRoomCode = new Map<
  string,
  { room: Room; roster: LiveRosterEntry[] }
>();
const inFlightHydrationByRoomCode = new Map<string, Promise<ActiveRoomHydrationResult>>();

/**
 * The last live-session row this process knows is stored for each room code:
 * read by hydration, or written by this process. Cleared by an explicit delete.
 * Backs the overwrite guard below.
 */
const knownPersistedSessionByRoomCode = new Map<string, { matchId: string; status: RoomLiveSessionStatus }>();

function rememberPersistedSession(row: Pick<RoomLiveSessionRow, 'room_code' | 'match_id' | 'status'>): void {
  knownPersistedSessionByRoomCode.set(row.room_code.trim().toUpperCase(), {
    matchId: row.match_id,
    status: row.status,
  });
}

const overwriteRefusalAlertKey = (roomCode: string) => `live-session-overwrite-refused:${roomCode}`;

/** A save for this room code went through: a later refusal alerts immediately again. */
function rememberWrittenSession(row: Pick<RoomLiveSessionRow, 'room_code' | 'match_id' | 'status'>): void {
  rememberPersistedSession(row);
  clearAlert(overwriteRefusalAlertKey(row.room_code.trim().toUpperCase()));
}

/**
 * Overwrite guard (tournament rooms): a room must not replace, or finalize and
 * delete, a stored session holding a game in progress ('playing' / 'hand_over')
 * for a different match. That is what an empty room created over an unrestored
 * game does after a restart. An explicit `deleteLiveRoomSession` lifts it.
 */
function refusesLiveSessionOverwrite(room: Room): boolean {
  if (inferLiveSessionSourceType(room) !== 'tournament') return false;
  const code = room.code.trim().toUpperCase();
  const known = knownPersistedSessionByRoomCode.get(code);
  if (!known || known.matchId === room.matchId) return false;
  if (known.status !== 'playing' && known.status !== 'hand_over') return false;
  log.error(
    { roomCode: code, storedMatchId: known.matchId, storedStatus: known.status, roomMatchId: room.matchId },
    'refused to overwrite a stored in-progress tournament session with a different match',
  );
  // Logged every time; Sentry gets the first and then at most one per 10 min per room code.
  if (shouldSendAlert(overwriteRefusalAlertKey(code))) {
    Sentry.captureMessage('[tournament] refused to overwrite a stored in-progress live session', {
      level: 'error',
      fingerprint: ['tournament-live-session-overwrite-refused', code],
      tags: {
        tournament_alert: 'live_session_overwrite_refused',
        room_code: code,
        tournament_id: room.scheduledTournamentId ?? undefined,
        match_id: room.scheduledTournamentMatchId ?? undefined,
      },
      extra: { roomCode: code, storedMatchId: known.matchId, storedStatus: known.status, roomMatchId: room.matchId },
    });
  }
  return true;
}

let liveSessionsTableAvailable: boolean | null = null;

let rosterResolver: ((roomCode: string) => LiveRosterEntry[]) | null = null;

export function configureLiveRoomPersistence(options: {
  resolveRoster: (roomCode: string) => LiveRosterEntry[];
}): void {
  rosterResolver = options.resolveRoster;
  // Production wires persistence once at boot. Allocate the writer epoch NOW, not at the first write: epoch order must be
  // process-boot order, or an old process that happens to persist for the first time late would outrank a newer one.
  void startWriterEpochInit();
}

function resolveRosterForPersist(room: Room): LiveRosterEntry[] {
  const fromSession = rosterResolver?.(room.code) ?? [];
  if (fromSession.length > 0) return fromSession;
  return room.players.map((seatId) => ({
    seatId,
    userId: null,
    username: 'Player',
  }));
}

/** Called from `registerLiveRoomPersistHook` after each committed room mutation. */
export function schedulePersistLiveRoomSessionForRoom(room: Room): void {
  schedulePersistLiveRoomSession(room, resolveRosterForPersist(room));
}

function isUuidLike(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

function isMissingRoomLiveSessionsTable(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return message.includes('room_live_sessions') && message.includes('does not exist');
}

function isValidTile(value: unknown): value is Tile {
  if (!value || typeof value !== 'object') return false;
  const tile = value as { low?: unknown; high?: unknown };
  return (
    typeof tile.low === 'number' &&
    Number.isFinite(tile.low) &&
    typeof tile.high === 'number' &&
    Number.isFinite(tile.high)
  );
}

function isRoomDurabilityFence(value: unknown): value is RoomDurabilityFence {
  if (!value || typeof value !== 'object') return false;
  const fence = value as { commitId?: unknown; asyncStateVersion?: unknown; stateSequence?: unknown; eventSequence?: unknown };
  return (
    typeof fence.commitId === 'string' &&
    typeof fence.asyncStateVersion === 'number' &&
    Number.isFinite(fence.asyncStateVersion) &&
    (typeof fence.stateSequence === 'number' || fence.stateSequence === null) &&
    typeof fence.eventSequence === 'number' &&
    Number.isFinite(fence.eventSequence)
  );
}

/**
 * Guard before writing `game_state` — ensures we never persist a client-masked
 * snapshot missing boneyard tiles or opponent hands.
 */
export function assertUnmaskedGameStateForPersistence(state: GameState): void {
  if (!Array.isArray(state.boneyard)) {
    throw new Error('live_persist: game_state.boneyard must be an array');
  }
  for (const tile of state.boneyard) {
    if (!isValidTile(tile)) {
      throw new Error('live_persist: game_state.boneyard contains invalid tile');
    }
  }
  if (!Array.isArray(state.deadTiles)) {
    throw new Error('live_persist: game_state.deadTiles must be an array');
  }
  for (const tile of state.deadTiles) {
    if (!isValidTile(tile)) {
      throw new Error('live_persist: game_state.deadTiles contains invalid tile');
    }
  }
  if (!Array.isArray(state.playerIds) || state.playerIds.length === 0) {
    throw new Error('live_persist: game_state.playerIds must be a non-empty array');
  }
  for (const playerId of state.playerIds) {
    const hand = state.players[playerId]?.hand;
    if (!Array.isArray(hand)) {
      throw new Error(`live_persist: game_state.players[${playerId}].hand must be an array`);
    }
    for (const tile of hand) {
      if (!isValidTile(tile)) {
        throw new Error(`live_persist: game_state.players[${playerId}].hand contains invalid tile`);
      }
    }
  }
}

export function inferLiveSessionSourceType(room: Room): RoomLiveSessionSourceType {
  switch (roomKind(room)) {
    case 'scheduled_tournament':
    case 'legacy_league':
      // `legacy_league` is now unreachable — Legacy League was decommissioned
      // (System 5); nothing sets `config.tournamentId` any more. The case is
      // kept for exhaustiveness / the `roomKind` contract.
      return 'tournament';
    case 'matchmaking':
      return 'matchmaking';
    case 'private':
      return 'private';
  }
}

export function inferLiveSessionStatus(room: Room): RoomLiveSessionStatus {
  if (room.abandonedAt) return 'abandoned';
  if (!room.state) return 'lobby';
  if (room.state.gameOver) return 'game_over';
  if (room.state.handOver) return 'hand_over';
  return 'playing';
}

export function isTerminalLiveSessionStatus(status: RoomLiveSessionStatus): boolean {
  return status === 'game_over' || status === 'abandoned';
}

export function serializeRoomShell(
  room: Room,
  options: { omitGhostMoveLogs?: boolean } = {},
): PersistedRoomShell {
  const actionReceipts = snapshotGameActionReceiptsForRoom(room.code);
  return {
    config: room.config,
    asyncStateVersion: room.asyncStateVersion,
    durabilityCommit: room.durability.persistedFence ? { ...room.durability.persistedFence } : null,
    nextHandReady: [...room.nextHandReady],
    rematchReady: [...room.rematchReady],
    matchStartReady: [...room.matchStartReady],
    lastHandEndedNotifiedHand: room.lastHandEndedNotifiedHand,
    lastHandEndedAtMs: room.lastHandEndedAtMs,
    lastBroadcastScores: { ...room.lastBroadcastScores },
    ghostMoveLogs: options.omitGhostMoveLogs ? {} : structuredClone(room.ghostMoveLogs),
    ghostTurnIndex: room.ghostTurnIndex,
    matchLogged: room.matchLogged,
    leadTracker: room.leadTracker ? { ...room.leadTracker } : null,
    ...(room.abandonedAt ? { abandonedAt: room.abandonedAt } : {}),
    ...(room.abandonedByUserId !== undefined ? { abandonedByUserId: room.abandonedByUserId } : {}),
    ...(room.abandonedWinnerUserId !== undefined
      ? { abandonedWinnerUserId: room.abandonedWinnerUserId }
      : {}),
    ...(room.abandonedReason ? { abandonedReason: room.abandonedReason } : {}),
    ...(room.abandonedForfeitReason ? { abandonedForfeitReason: room.abandonedForfeitReason } : {}),
    ...(room.scheduledTournamentBotTier
      ? { scheduledTournamentBotTier: room.scheduledTournamentBotTier }
      : {}),
    ...(actionReceipts.length > 0 ? { actionReceipts } : {}),
  };
}

function parseCompletionRecovery(raw: unknown): CompletionRecoveryState | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.attempts !== 'number' || !Number.isFinite(value.attempts)) return null;
  return {
    attempts: value.attempts,
    lastAttemptAt: typeof value.lastAttemptAt === 'string' ? value.lastAttemptAt : '',
    lastError: typeof value.lastError === 'string' ? value.lastError : '',
    ...(typeof value.quarantinedAt === 'string' ? { quarantinedAt: value.quarantinedAt } : {}),
    ...(typeof value.transientFailures === 'number' && Number.isFinite(value.transientFailures)
      ? { transientFailures: value.transientFailures }
      : {}),
  };
}

export function parseRoomShell(raw: unknown): PersistedRoomShell {
  const shell = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    config: (shell.config && typeof shell.config === 'object' ? shell.config : {}) as Partial<Config>,
    asyncStateVersion: typeof shell.asyncStateVersion === 'number' ? shell.asyncStateVersion : 0,
    durabilityCommit: isRoomDurabilityFence(shell.durabilityCommit)
      ? (shell.durabilityCommit as RoomDurabilityFence)
      : null,
    nextHandReady: Array.isArray(shell.nextHandReady)
      ? shell.nextHandReady.filter((id): id is string => typeof id === 'string')
      : [],
    rematchReady: Array.isArray(shell.rematchReady)
      ? shell.rematchReady.filter((id): id is string => typeof id === 'string')
      : [],
    matchStartReady: Array.isArray(shell.matchStartReady)
      ? shell.matchStartReady.filter((id): id is string => typeof id === 'string')
      : [],
    lastHandEndedNotifiedHand:
      typeof shell.lastHandEndedNotifiedHand === 'number' ? shell.lastHandEndedNotifiedHand : null,
    lastHandEndedAtMs: typeof shell.lastHandEndedAtMs === 'number' ? shell.lastHandEndedAtMs : null,
    lastBroadcastScores:
      shell.lastBroadcastScores && typeof shell.lastBroadcastScores === 'object'
        ? (shell.lastBroadcastScores as Record<string, number>)
        : {},
    ghostMoveLogs:
      shell.ghostMoveLogs && typeof shell.ghostMoveLogs === 'object'
        ? structuredClone(shell.ghostMoveLogs as Record<string, GhostMoveLogEntry[]>)
        : {},
    ghostTurnIndex: typeof shell.ghostTurnIndex === 'number' ? shell.ghostTurnIndex : 0,
    matchLogged: shell.matchLogged === true,
    leadTracker:
      shell.leadTracker && typeof shell.leadTracker === 'object'
        ? (shell.leadTracker as LeadTracker)
        : null,
    ...(typeof shell.abandonedAt === 'string' ? { abandonedAt: shell.abandonedAt } : {}),
    ...(shell.abandonedByUserId === null || typeof shell.abandonedByUserId === 'string'
      ? { abandonedByUserId: shell.abandonedByUserId as string | null }
      : {}),
    ...(shell.abandonedWinnerUserId === null || typeof shell.abandonedWinnerUserId === 'string'
      ? { abandonedWinnerUserId: shell.abandonedWinnerUserId as string | null }
      : {}),
    ...(shell.abandonedReason === 'forfeit' || shell.abandonedReason === 'abandon'
      ? { abandonedReason: shell.abandonedReason }
      : {}),
    ...(isForfeitReason(shell.abandonedForfeitReason)
      ? { abandonedForfeitReason: shell.abandonedForfeitReason }
      : {}),
    ...(typeof shell.completionPending === 'boolean'
      ? { completionPending: shell.completionPending }
      : {}),
    ...(parseCompletionRecovery(shell.completionRecovery)
      ? { completionRecovery: parseCompletionRecovery(shell.completionRecovery)! }
      : {}),
    ...(shell.scheduledTournamentBotTier === 'standard' ||
    shell.scheduledTournamentBotTier === 'elite' ||
    shell.scheduledTournamentBotTier === 'master'
      ? { scheduledTournamentBotTier: shell.scheduledTournamentBotTier }
      : {}),
    ...(Array.isArray(shell.actionReceipts)
      ? { actionReceipts: shell.actionReceipts as PersistedGameActionReceipt[] }
      : {}),
    ...(shell.logStorage === 'entries' ? { logStorage: 'entries' as const } : {}),
    ...(shell.logStorage === 'entries'
      ? { eventCount: typeof shell.eventCount === 'number' ? shell.eventCount : NaN }
      : {}),
    ...(shell.ghostMoveLogCounts && typeof shell.ghostMoveLogCounts === 'object'
      ? { ghostMoveLogCounts: { ...(shell.ghostMoveLogCounts as Record<string, number>) } }
      : shell.logStorage === 'entries' ? { ghostMoveLogCounts: { invalid: NaN } } : {}),
  };
}

function cloneGameState(state: GameState): GameState {
  return structuredClone(state) as GameState;
}

function normalizeRosterEntry(raw: unknown): LiveRosterEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const entry = raw as { seatId?: unknown; userId?: unknown; username?: unknown };
  if (typeof entry.seatId !== 'string' || !entry.seatId.trim()) return null;
  return {
    seatId: entry.seatId,
    userId: typeof entry.userId === 'string' ? entry.userId : null,
    username: typeof entry.username === 'string' ? entry.username : 'Player',
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Writer epoch + restore intent (database fence: 2026-10-16_room_live_session_generation_fence.sql)
// ---------------------------------------------------------------------------------------------------------------
/**
 * A process's writer-order identity is FIXED FOR ITS LIFETIME. It is decided exactly once, by the boot initialization that
 * configureLiveRoomPersistence() starts: a positive epoch from next_room_writer_epoch(), or, if that single boot attempt fails,
 * legacy epoch 0. Nothing changes it afterwards, so a process that has persisted as epoch 0 can never later turn into a positive
 * (newer) epoch and outrank a process that booted after it. A restart allocates again. null = the initialization is still running.
 */
let writerEpoch: number | null = null;
let writerEpochInit: Promise<void> | null = null;
/** Rooms whose next snapshot is guard.restoreLiveSession: it may recreate the room's newest retired match. */
const restoreIntentRoomCodes = new Set<string>();

/** Declare that the next snapshot of this room re-creates a row the archive just deleted (reconnect during cleanup). */
export function markLiveRoomSessionRestoreIntent(roomCode: string): void {
  restoreIntentRoomCodes.add(roomCode.trim().toUpperCase());
}

/**
 * True only while the boot initialization is RUNNING: a persist waits for it, so nothing is ever written under a provisional identity.
 * A persist never starts an allocation itself: only configureLiveRoomPersistence() (boot) can, which is what keeps the identity boot-fixed.
 */
function writerEpochWouldBlock(): boolean {
  return writerEpoch === null && writerEpochInit !== null;
}

/** Test seam: model a booted process whose identity is already fixed (null = it never obtained one, i.e. frozen at legacy 0). */
export function setLiveRoomWriterEpochForTests(epoch: number | null): void {
  writerEpoch = epoch ?? 0;
  writerEpochInit = Promise.resolve();
  writerEpochOutcome = epoch ? 'allocated' : 'failed';
}

/** This process's boot-fixed writer epoch (0 = legacy/unallocated). Read-only; used by stale-instance guards. */
export function getLiveRoomWriterEpoch(): number {
  return writerEpoch ?? 0;
}

/** Resolves once this process's writer-order identity has been fixed (boot initialization finished), successfully or as legacy 0. */
export async function settleLiveRoomWriterEpoch(): Promise<void> {
  await writerEpochInit;
}

/**
 * Waits between boot attempts at next_room_writer_epoch(): five attempts over about 11 s. The retry exists only while the boot
 * promise is pending (a persist already waits for it), so no write is ever made under a provisional identity, and it ends with
 * the same fixed-for-life result as before. The cost of waiting is that this process may draw a later epoch than a process that
 * booted after it; that only matters to two processes booting within the same few seconds, and the alternative (giving up at the
 * first transient error) leaves this process a legacy epoch-0 writer that the database fence refuses for every room an
 * earlier or later epoch has touched.
 */
export const WRITER_EPOCH_BOOT_BACKOFF_MS = [500, 1_500, 3_000, 6_000] as const;

export type LiveRoomWriterEpochStatus = {
  /** uninitialized: persistence was never configured in this process. pending: allocation is still running or retrying. */
  state: 'uninitialized' | 'pending' | 'allocated' | 'legacy_fence_absent' | 'failed';
  epoch: number;
  attempts: number;
  lastError?: string;
};

let writerEpochOutcome: 'allocated' | 'legacy_fence_absent' | 'failed' | null = null;
let writerEpochAttempts = 0;
let writerEpochLastError: string | undefined;

/** What /ready reports. `failed` = legacy epoch 0 because the database could not be reached at boot: replace the process. */
export function getLiveRoomWriterEpochStatus(): LiveRoomWriterEpochStatus {
  const state = writerEpochOutcome ?? (writerEpochInit === null && writerEpoch === null ? 'uninitialized' : 'pending');
  return {
    state,
    epoch: writerEpoch ?? 0,
    attempts: writerEpochAttempts,
    ...(writerEpochLastError ? { lastError: writerEpochLastError } : {}),
  };
}

/** The database has no next_room_writer_epoch(): the fence migration is not installed, so legacy writers are expected. */
function isMissingEpochFunction(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('PGRST202') || (message.includes('next_room_writer_epoch') && /404|does not exist|could not find/i.test(message));
}

/** A failure that can plausibly clear in seconds: a timeout, an open circuit breaker, a 5xx/429/408, or a network-level error. */
function isTransientEpochError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /timed out|circuit breaker|request failed: (?:5\d\d|429|408)|fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|socket hang up|network/i.test(message);
}

async function allocateWriterEpochOnce(): Promise<void> {
  for (let attempt = 0; attempt <= WRITER_EPOCH_BOOT_BACKOFF_MS.length; attempt += 1) {
    writerEpochAttempts = attempt + 1;
    try {
      const value = await supabaseFetch<unknown>('/rest/v1/rpc/next_room_writer_epoch', { method: 'POST', body: '{}' });
      const epoch = typeof value === 'string' ? Number(value) : value;
      if (typeof epoch === 'number' && Number.isFinite(epoch) && epoch > 0) {
        writerEpoch = epoch;
        writerEpochOutcome = 'allocated';
        return;
      }
      // A reply that is not a positive number will not improve by asking again.
      writerEpochLastError = `unexpected epoch value: ${String(value)}`;
      break;
    } catch (error) {
      writerEpochLastError = error instanceof Error ? error.message : String(error);
      if (isMissingEpochFunction(error)) {
        writerEpoch = 0;
        writerEpochOutcome = 'legacy_fence_absent';
        log.warn('writer epoch not allocated: next_room_writer_epoch() is not installed, so this process persists as legacy epoch 0 (the fence migration is not applied)');
        return;
      }
      if (!isTransientEpochError(error)) break; // configuration or protocol errors are not worth waiting for
    }
    const wait = WRITER_EPOCH_BOOT_BACKOFF_MS[attempt];
    if (wait === undefined) break;
    log.warn({ attempt: attempt + 1, retryInMs: wait, error: writerEpochLastError }, 'writer epoch allocation failed at boot; retrying');
    await new Promise<void>((resolve) => setTimeout(resolve, wait));
  }
  writerEpoch = 0;
  writerEpochOutcome = 'failed';
  log.error({ attempts: writerEpochAttempts, error: writerEpochLastError }, 'writer epoch could not be allocated at boot: this process persists rooms as legacy epoch 0 for its whole lifetime (restart it to obtain an epoch)');
  Sentry.captureMessage('[persistence] writer epoch could not be allocated at boot (legacy epoch 0 for the process lifetime)', {
    level: 'error',
    extra: { attempts: writerEpochAttempts, error: writerEpochLastError },
  });
}

/** Starts (once) the boot initialization that fixes this process's writer-order identity. Every later call returns the same promise. */
function startWriterEpochInit(): Promise<void> {
  writerEpochInit ??= allocateWriterEpochOnce();
  return writerEpochInit;
}

export function buildLiveSessionRow(
  room: Room,
  roster: LiveRosterEntry[],
  commitFence: RoomDurabilityFence = captureRoomDurabilityFence(room),
  options: { omitLogs?: boolean } = {},
): RoomLiveSessionRow {
  const status = inferLiveSessionStatus(room);
  const gameState = room.state ? cloneGameState(room.state) : null;
  if (gameState) {
    assertUnmaskedGameStateForPersistence(gameState);
  }

  const participantUserIds = roster
    .map((entry) => entry.userId)
    .filter((userId): userId is string => isUuidLike(userId));

  const firstEventTs = room.events[0]?.timestamp;
  const nowIso = new Date().toISOString();

  return {
    room_code: room.code,
    match_id: room.matchId,
    status,
    source_type: inferLiveSessionSourceType(room),
    game_state: gameState,
    game_state_sequence: gameState?.sequence ?? 0,
    room_shell: {
      ...serializeRoomShell(room, { omitGhostMoveLogs: options.omitLogs }),
      durabilityCommit: { ...commitFence },
      // Terminal and owing completion => this row IS the replay source. Derived on
      // every snapshot so a restart sees the intent without any in-memory state.
      completionPending: roomOwesTerminalCompletion(room, roster),
      ...(writerEpoch ? { writerEpoch } : {}),
    },
    engine_seat_ids: [...room.players],
    roster: roster.map((entry) => ({ ...entry })),
    event_log_version: room.eventLogVersion,
    last_event_sequence: room.eventSequence,
    events: options.omitLogs ? [] : structuredClone(room.events),
    participant_user_ids: participantUserIds,
    matchmaking_match_id: room.matchmakingMatchId ?? null,
    scheduled_tournament_id: room.scheduledTournamentId ?? null,
    scheduled_tournament_match_id: room.scheduledTournamentMatchId ?? null,
    started_at: typeof firstEventTs === 'string' ? firstEventTs : nowIso,
    updated_at: nowIso,
    created_at: nowIso,
  };
}

function toUpsertPayload(row: RoomLiveSessionRow): Record<string, unknown> {
  return {
    room_code: row.room_code,
    match_id: row.match_id,
    status: row.status,
    source_type: row.source_type,
    game_state: row.game_state,
    game_state_sequence: row.game_state_sequence,
    room_shell: row.room_shell,
    engine_seat_ids: row.engine_seat_ids,
    roster: row.roster,
    event_log_version: row.event_log_version,
    last_event_sequence: row.last_event_sequence,
    events: row.events,
    participant_user_ids: row.participant_user_ids,
    matchmaking_match_id: row.matchmaking_match_id,
    scheduled_tournament_id: row.scheduled_tournament_id,
    scheduled_tournament_match_id: row.scheduled_tournament_match_id,
    started_at: row.started_at,
    updated_at: row.updated_at,
  };
}

function parseLiveSessionRow(raw: Record<string, unknown>): RoomLiveSessionRow | null {
  if (typeof raw.room_code !== 'string' || typeof raw.match_id !== 'string') return null;
  const status = raw.status;
  const sourceType = raw.source_type;
  if (
    status !== 'lobby' &&
    status !== 'playing' &&
    status !== 'hand_over' &&
    status !== 'game_over' &&
    status !== 'abandoned'
  ) {
    return null;
  }
  if (sourceType !== 'private' && sourceType !== 'matchmaking' && sourceType !== 'tournament') {
    return null;
  }

  const gameStateRaw = raw.game_state;
  let gameState: GameState | null = null;
  if (gameStateRaw && typeof gameStateRaw === 'object') {
    gameState = structuredClone(gameStateRaw) as GameState;
    assertUnmaskedGameStateForPersistence(gameState);
  }

  const roster = Array.isArray(raw.roster)
    ? raw.roster.map(normalizeRosterEntry).filter((entry): entry is LiveRosterEntry => entry !== null)
    : [];

  return {
    room_code: raw.room_code.trim().toUpperCase(),
    match_id: raw.match_id,
    status,
    source_type: sourceType,
    game_state: gameState,
    game_state_sequence:
      typeof raw.game_state_sequence === 'number' ? raw.game_state_sequence : gameState?.sequence ?? 0,
    room_shell: parseRoomShell(raw.room_shell),
    engine_seat_ids: Array.isArray(raw.engine_seat_ids)
      ? raw.engine_seat_ids.filter((id): id is string => typeof id === 'string')
      : [],
    roster,
    event_log_version: typeof raw.event_log_version === 'number' ? raw.event_log_version : 1,
    last_event_sequence: typeof raw.last_event_sequence === 'number' ? raw.last_event_sequence : 0,
    events: Array.isArray(raw.events) ? structuredClone(raw.events as RoomMatchEvent[]) : [],
    participant_user_ids: Array.isArray(raw.participant_user_ids)
      ? raw.participant_user_ids.filter((id): id is string => typeof id === 'string' && isUuidLike(id))
      : [],
    matchmaking_match_id:
      typeof raw.matchmaking_match_id === 'string' ? raw.matchmaking_match_id : null,
    scheduled_tournament_id:
      typeof raw.scheduled_tournament_id === 'string' ? raw.scheduled_tournament_id : null,
    scheduled_tournament_match_id:
      typeof raw.scheduled_tournament_match_id === 'string'
        ? raw.scheduled_tournament_match_id
        : null,
    started_at: typeof raw.started_at === 'string' ? raw.started_at : null,
    updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : new Date().toISOString(),
    created_at: typeof raw.created_at === 'string' ? raw.created_at : new Date().toISOString(),
  };
}

type LoadLiveRoomSessionResult =
  | { kind: 'found'; row: RoomLiveSessionRow }
  | { kind: 'not_found' }
  | { kind: 'snapshot_invalid'; error: string }
  | { kind: 'persistence_unavailable'; error: string };

type LiveRoomHydrationValidationResult =
  | { ok: true }
  | {
      ok: false;
      kind: 'shell_only' | 'snapshot_freshness_unknown' | 'snapshot_stale' | 'snapshot_invalid';
      error: string;
    };

function validateLiveRoomHydrationRow(
  requestedRoomCode: string,
  row: RoomLiveSessionRow,
): LiveRoomHydrationValidationResult {
  const normalizedRoomCode = requestedRoomCode.trim().toUpperCase();
  if (row.room_code !== normalizedRoomCode) {
    return { ok: false, kind: 'snapshot_invalid', error: 'snapshot_room_code_mismatch' };
  }
  if (row.status === 'game_over' || row.status === 'abandoned') {
    return { ok: false, kind: 'snapshot_stale', error: 'snapshot_terminal' };
  }
  if (row.status === 'lobby') {
    return { ok: false, kind: 'shell_only', error: 'snapshot_has_no_active_gameplay' };
  }
  if (!row.room_shell.durabilityCommit) {
    return {
      ok: false,
      kind: 'snapshot_freshness_unknown',
      error: 'snapshot_missing_commit_fence',
    };
  }
  if (!row.game_state) {
    return { ok: false, kind: 'snapshot_invalid', error: 'snapshot_missing_game_state' };
  }
  if (!Array.isArray(row.engine_seat_ids) || row.engine_seat_ids.length !== 2) {
    return { ok: false, kind: 'snapshot_invalid', error: 'snapshot_invalid_engine_seats' };
  }
  if (!Array.isArray(row.roster) || row.roster.length < 2) {
    return { ok: false, kind: 'snapshot_invalid', error: 'snapshot_missing_roster' };
  }
  const rosterSeatIds = new Set(row.roster.map((entry) => entry.seatId));
  if (!row.engine_seat_ids.every((seatId) => rosterSeatIds.has(seatId))) {
    return { ok: false, kind: 'snapshot_invalid', error: 'snapshot_roster_seat_mismatch' };
  }
  if (row.game_state.playerIds.length !== 2) {
    return { ok: false, kind: 'snapshot_invalid', error: 'snapshot_invalid_player_ids' };
  }
  const playerIdsMatch =
    row.game_state.playerIds.length === row.engine_seat_ids.length &&
    row.game_state.playerIds.every((seatId, index) => seatId === row.engine_seat_ids[index]);
  if (!playerIdsMatch) {
    return { ok: false, kind: 'snapshot_invalid', error: 'snapshot_player_seat_mismatch' };
  }
  if (
    typeof row.game_state.sequence !== 'number' ||
    !Number.isFinite(row.game_state.sequence) ||
    row.game_state.sequence < 0
  ) {
    return { ok: false, kind: 'snapshot_invalid', error: 'snapshot_invalid_state_sequence' };
  }
  if (row.game_state_sequence !== row.game_state.sequence) {
    return { ok: false, kind: 'snapshot_stale', error: 'snapshot_state_sequence_mismatch' };
  }
  if (
    typeof row.last_event_sequence !== 'number' ||
    !Number.isFinite(row.last_event_sequence) ||
    row.last_event_sequence < 0
  ) {
    return { ok: false, kind: 'snapshot_invalid', error: 'snapshot_invalid_event_sequence' };
  }
  const maxEventSequence = row.events.reduce(
    (max, event) => Math.max(max, typeof event.sequence === 'number' ? event.sequence : 0),
    0,
  );
  if (maxEventSequence > row.last_event_sequence) {
    return { ok: false, kind: 'snapshot_stale', error: 'snapshot_event_sequence_mismatch' };
  }
  if (typeof row.room_shell.asyncStateVersion !== 'number' || row.room_shell.asyncStateVersion < 0) {
    return { ok: false, kind: 'snapshot_invalid', error: 'snapshot_invalid_async_state_version' };
  }
  if (
    row.room_shell.durabilityCommit.asyncStateVersion !== row.room_shell.asyncStateVersion ||
    row.room_shell.durabilityCommit.stateSequence !== row.game_state.sequence ||
    row.room_shell.durabilityCommit.eventSequence !== row.last_event_sequence
  ) {
    return { ok: false, kind: 'snapshot_stale', error: 'snapshot_commit_fence_mismatch' };
  }
  const expectedStatus = row.game_state.gameOver
    ? 'game_over'
    : row.game_state.handOver
      ? 'hand_over'
      : 'playing';
  if (row.status !== expectedStatus) {
    return { ok: false, kind: 'snapshot_stale', error: 'snapshot_status_mismatch' };
  }
  if (row.game_state.gameOver) {
    return { ok: false, kind: 'snapshot_stale', error: 'snapshot_terminal_state' };
  }
  return { ok: true };
}

function assertJsonSerializable(value: unknown, label: string): void {
  try {
    JSON.stringify(value);
  } catch (error) {
    throw new Error(
      `live_persist: ${label} is not JSON-serializable: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

type PersistLiveSessionAttemptResult =
  | { ok: true }
  | { ok: false; status: 'degraded' | 'failed'; error: string };

async function persistLiveSessionRowNow(
  row: RoomLiveSessionRow,
): Promise<PersistLiveSessionAttemptResult> {
  if (liveSessionsTableAvailable === false) {
    return {
      ok: false,
      status: 'failed',
      error: 'room_live_sessions table unavailable',
    };
  }

  const payload = toUpsertPayload(row);
  assertJsonSerializable(payload.game_state, 'game_state');
  assertJsonSerializable(payload.room_shell, 'room_shell');
  assertJsonSerializable(payload.events, 'events');
  assertJsonSerializable(payload.roster, 'roster');
  try {
    await supabaseFetch<RoomLiveSessionRow[]>(
      '/rest/v1/room_live_sessions?on_conflict=room_code',
      {
        method: 'POST',
        headers: {
          Prefer: 'return=minimal,resolution=merge-duplicates',
        },
        body: JSON.stringify([payload]),
      },
    );
    liveSessionsTableAvailable = true;
    rememberWrittenSession(row);
    return { ok: true };
  } catch (error) {
    const fenced = fencedLiveSessionWrite(error);
    if (fenced) {
      log.error({ roomCode: row.room_code, error: fenced.error }, 'room_live_sessions write refused by the database fence');
      return fenced;
    }
    if (isMissingRoomLiveSessionsTable(error)) {
      liveSessionsTableAvailable = false;
      log.warn('room_live_sessions table missing; skipping live persist');
      return {
        ok: false,
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
      };
    }
    const errorMessage = error instanceof Error ? error.message : String(error);
    log.warn({ roomCode: row.room_code, error: errorMessage }, 'room_live_sessions persist failed');
    return {
      ok: false,
      status: 'degraded',
      error: errorMessage,
    };
  }
}


// ---------------------------------------------------------------------------
// Incremental logs (S1): LIVE_SESSION_LOG_ENTRIES=true
// ---------------------------------------------------------------------------

/**
 * Off unless LIVE_SESSION_LOG_ENTRIES is exactly "true". Read per write.
 * Hydration reads entries-mode rows whatever the flag says, so turning it off
 * again never strands a room written while it was on.
 */
export function isLiveSessionLogEntriesEnabled(): boolean {
  return process.env.LIVE_SESSION_LOG_ENTRIES === 'true';
}

export const LIVE_SESSION_EVENTS_STREAM = 'events';
const GHOST_STREAM_PREFIX = 'ghost:';
/** After the RPC is found missing, use full rows for this long, then try again. */
export const LOG_ENTRIES_UNAVAILABLE_RETRY_MS = 10 * 60_000;
/**
 * After the entries write fails for any other reason (5xx, timeout, entries table missing, ...), use full rows for this
 * long, then try again. Shorter than the missing-RPC wait because these are usually transient.
 */
export const LOG_ENTRIES_FAILURE_COOLDOWN_MS = 60_000;

/**
 * What this process last confirmed in the database for one log: its length,
 * and the in-memory entry object at length - 1. Appends keep earlier entry
 * objects (`events.push`, `[...log, entry]`); a rematch reset or a rollback
 * replaces them, so a different object at that index means the log was
 * rewritten and is sent again from index 0.
 */
export type ConfirmedLogStream = { length: number; last: unknown };
export type ConfirmedLogs = { events: ConfirmedLogStream; ghost: Record<string, ConfirmedLogStream> };
export type LiveSessionLogEntry = { stream: string; idx: number; entry: unknown };

const persistedLogLengthsByRoomCode = new Map<string, ConfirmedLogs>();

function confirmedStream(log: readonly unknown[]): ConfirmedLogStream {
  return { length: log.length, last: log.length > 0 ? log[log.length - 1] : undefined };
}

export function confirmedLogsForRoom(room: Room): ConfirmedLogs {
  return {
    events: confirmedStream(room.events),
    ghost: Object.fromEntries(
      Object.entries(room.ghostMoveLogs).map(([seatId, log]) => [seatId, confirmedStream(log)]),
    ),
  };
}

function resumeIndex(log: readonly unknown[], confirmed: ConfirmedLogStream | undefined): number {
  if (!confirmed || confirmed.length === 0) return 0;
  if (confirmed.length > log.length) return 0;
  return log[confirmed.length - 1] === confirmed.last ? confirmed.length : 0;
}
let logEntriesUnavailableUntilMs = 0;

/**
 * Entries this write must send (everything after the last confirmed entry, or
 * the whole log if it was rewritten), plus what the write confirms. Hydration
 * reads only below the snapshot's counts, so entries a shorter log leaves
 * behind in the table are never read, and the next write at that index
 * overwrites them.
 */
export function buildLogEntriesSince(
  room: Room,
  since: ConfirmedLogs | undefined,
): { entries: LiveSessionLogEntry[]; confirmed: ConfirmedLogs } {
  const entries: LiveSessionLogEntry[] = [];
  for (let idx = resumeIndex(room.events, since?.events); idx < room.events.length; idx += 1) {
    entries.push({ stream: LIVE_SESSION_EVENTS_STREAM, idx, entry: structuredClone(room.events[idx]) });
  }
  for (const [seatId, log] of Object.entries(room.ghostMoveLogs)) {
    for (let idx = resumeIndex(log, since?.ghost[seatId]); idx < log.length; idx += 1) {
      entries.push({ stream: `${GHOST_STREAM_PREFIX}${seatId}`, idx, entry: structuredClone(log[idx]) });
    }
  }
  return { entries, confirmed: confirmedLogsForRoom(room) };
}

/**
 * The database fence (2026-10-16_room_live_session_monotonic_fence.sql) refused this snapshot: the
 * stored room is newer, terminal, or owes its completion. Retrying the same snapshot can never
 * succeed, so this is a terminal 'failed' state for this process, not a 'degraded' retry.
 */
const FENCED_LIVE_SESSION_WRITE =
  /room_live_session_(?:stale_writer|stale_write|stale_generation|retired_match|terminal_regression|owes_completion)(?![a-z_])/;
function fencedLiveSessionWrite(error: unknown): Extract<PersistLiveSessionAttemptResult, { ok: false }> | null {
  const message = error instanceof Error ? error.message : String(error);
  const match = FENCED_LIVE_SESSION_WRITE.exec(message);
  return match ? { ok: false, status: 'failed', error: match[0] } : null;
}

/**
 * The RPC does not exist (PostgREST PGRST202, or Postgres naming the function). A request timeout or an open circuit
 * breaker also carry the request path, which contains the function name, but say nothing about it being missing.
 */
function isMissingPersistFunction(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('PGRST202')) return true;
  if (/Supabase request timed out|circuit breaker is open/i.test(message)) return false;
  return message.includes('persist_room_live_session');
}

/** A short label for why the entries write failed, for the fallback log line. */
function entriesFailureReason(message: string): string {
  if (/Supabase request timed out/i.test(message)) return 'timeout';
  if (/circuit breaker is open/i.test(message)) return 'circuit_open';
  if (/room_live_session_entries/i.test(message) && /does not exist|42P01/i.test(message)) return 'entries_table_missing';
  const status = /request failed: (\d{3})/.exec(message)?.[1];
  return status ? `http_${status}` : 'rpc_error';
}

async function persistLiveSessionEntriesNow(
  row: RoomLiveSessionRow,
  entries: LiveSessionLogEntry[],
): Promise<PersistLiveSessionAttemptResult | 'function_missing'> {
  const payload = toUpsertPayload(row);
  assertJsonSerializable(payload.game_state, 'game_state');
  assertJsonSerializable(payload.room_shell, 'room_shell');
  assertJsonSerializable(entries, 'entries');
  try {
    await supabaseFetch('/rest/v1/rpc/persist_room_live_session', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ p_session: payload, p_entries: entries }),
    });
    liveSessionsTableAvailable = true;
    return { ok: true };
  } catch (error) {
    const fenced = fencedLiveSessionWrite(error);
    if (fenced) {
      log.error({ roomCode: row.room_code, error: fenced.error }, 'room_live_sessions write refused by the database fence');
      return fenced;
    }
    if (isMissingPersistFunction(error)) return 'function_missing';
    // Not logged here: persistLiveSessionForRoom logs it with what it does next (fall back to the full row).
    const errorMessage = error instanceof Error ? error.message : String(error);
    return { ok: false, status: 'degraded', error: errorMessage };
  }
}

/**
 * guard.restoreLiveSession: re-create the row the archive just deleted, through the RPC that declares restore intent.
 * The database still refuses it unless this match is the room's NEWEST generation. A schema that predates the
 * `p_restore` argument falls back to the ordinary row write (it has no retirement to restore from).
 */
async function persistLiveSessionRestoreNow(row: RoomLiveSessionRow): Promise<PersistLiveSessionAttemptResult> {
  try {
    await supabaseFetch('/rest/v1/rpc/persist_room_live_session', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ p_session: toUpsertPayload(row), p_entries: [], p_restore: true }),
    });
    liveSessionsTableAvailable = true;
    rememberWrittenSession(row);
    return { ok: true };
  } catch (error) {
    const fenced = fencedLiveSessionWrite(error);
    if (fenced) {
      log.error({ roomCode: row.room_code, error: fenced.error }, 'room_live_sessions restore refused by the database fence');
      return fenced;
    }
    if (isMissingPersistFunction(error)) return persistLiveSessionRowNow(row);
    const errorMessage = error instanceof Error ? error.message : String(error);
    log.warn({ roomCode: row.room_code, error: errorMessage }, 'room_live_sessions restore persist failed');
    return { ok: false, status: 'degraded', error: errorMessage };
  }
}

/** One durable write for `room` at `commitFence`, in whichever mode is on. */
async function persistLiveSessionForRoom(
  room: Room,
  roster: LiveRosterEntry[],
  commitFence: RoomDurabilityFence,
): Promise<PersistLiveSessionAttemptResult> {
  const roomCode = room.code.trim().toUpperCase();
  if (refusesLiveSessionOverwrite(room)) {
    return { ok: false, status: 'failed', error: 'live_session_overwrite_refused' };
  }
  if (writerEpochWouldBlock()) await writerEpochInit;
  if (restoreIntentRoomCodes.has(roomCode)) {
    persistedLogLengthsByRoomCode.delete(roomCode);
    const restored = await persistLiveSessionRestoreNow(buildLiveSessionRow(room, roster, commitFence));
    if (restored.ok) restoreIntentRoomCodes.delete(roomCode);
    return restored;
  }
  if (!isLiveSessionLogEntriesEnabled() || Date.now() < logEntriesUnavailableUntilMs || liveSessionsTableAvailable === false) {
    persistedLogLengthsByRoomCode.delete(roomCode);
    return persistLiveSessionRowNow(buildLiveSessionRow(room, roster, commitFence));
  }
  const { entries, confirmed } = buildLogEntriesSince(room, persistedLogLengthsByRoomCode.get(roomCode));
  const row = buildLiveSessionRow(room, roster, commitFence, { omitLogs: true });
  row.room_shell = {
    ...row.room_shell,
    logStorage: 'entries',
    eventCount: confirmed.events.length,
    ghostMoveLogCounts: Object.fromEntries(
      Object.entries(confirmed.ghost).map(([seatId, stream]) => [seatId, stream.length]),
    ),
  };
  const result = await persistLiveSessionEntriesNow(row, entries);
  if (result === 'function_missing') {
    logEntriesUnavailableUntilMs = Date.now() + LOG_ENTRIES_UNAVAILABLE_RETRY_MS;
    log.error(
      { roomCode, reason: 'rpc_missing', retryInMs: LOG_ENTRIES_UNAVAILABLE_RETRY_MS },
      'LIVE_SESSION_LOG_ENTRIES is on but persist_room_live_session is missing; writing full rows (apply 2026-10-05_room_live_session_entries.sql)',
    );
    persistedLogLengthsByRoomCode.delete(roomCode);
    return persistLiveSessionRowNow(buildLiveSessionRow(room, roster, commitFence));
  }
  // Any other failure that is not a fence rejection: the match must keep going, so write the whole row for this same
  // persist and stay on full rows for a short cooldown. A fence rejection comes back as status 'failed' and is returned
  // as-is below: a full-row write would be refused by the same fence, and must never be used to get around it.
  if (!result.ok && result.status === 'degraded') {
    const reason = entriesFailureReason(result.error);
    logEntriesUnavailableUntilMs = Date.now() + LOG_ENTRIES_FAILURE_COOLDOWN_MS;
    log.warn(
      { roomCode, reason, error: result.error, cooldownMs: LOG_ENTRIES_FAILURE_COOLDOWN_MS },
      'LIVE_SESSION_LOG_ENTRIES write failed; writing the full row for this persist and using full rows for the cooldown',
    );
    // The entries table may or may not hold what this process thought it confirmed: forget it, so the return to entries
    // mode resends every entry from index 0.
    persistedLogLengthsByRoomCode.delete(roomCode);
    return persistLiveSessionRowNow(buildLiveSessionRow(room, roster, commitFence));
  }
  if (result.ok) {
    persistedLogLengthsByRoomCode.set(roomCode, confirmed);
    rememberWrittenSession(row);
  }
  return result;
}

type LoadedLogEntryRow = { stream: string; idx: number; entry: unknown };

/**
 * Rebuild `events` and `ghostMoveLogs` for an entries-mode row from
 * room_live_session_entries. Only indexes below the snapshot's counts are
 * used; a missing one makes the snapshot invalid rather than silently short.
 */
async function attachLogEntries(row: RoomLiveSessionRow): Promise<{ ok: true } | { ok: false; error: string }> {
  const shell = row.room_shell;
  const eventCount = shell.eventCount ?? 0;
  const ghostCounts = shell.ghostMoveLogCounts ?? {};
  const counts = new Map<string, number>([
    [LIVE_SESSION_EVENTS_STREAM, eventCount],
    ...Object.entries(ghostCounts).map(([seatId, count]) => [`${GHOST_STREAM_PREFIX}${seatId}`, count] as const),
  ]);
  // Persisted JSON is untrusted. Never turn invalid counts into a scan or a
  // loop; bound the total recovery allocation as well as each response.
  if ([...counts.values()].some((count) => !Number.isSafeInteger(count) || count < 0)) {
    return { ok: false, error: 'snapshot_log_counts_invalid' };
  }
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  if (!Number.isSafeInteger(total) || total > 100_000) {
    return { ok: false, error: 'snapshot_log_counts_invalid' };
  }
  const quote = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const streams = [...counts].filter(([, count]) => count > 0);
  const loaded: LoadedLogEntryRow[] = [];
  let after: LoadedLogEntryRow | undefined;
  while (loaded.length < total) {
    const limit = Math.min(500, total - loaded.length);
    const params = new URLSearchParams({
      select: 'stream,idx,entry', room_code: `eq.${row.room_code}`,
      order: 'stream.asc,idx.asc', limit: String(limit),
      // Exclude stale rematch tails BEFORE paging, so they cannot consume a
      // page and hide the current snapshot's other streams.
      or: `(${streams.map(([stream, count]) => `and(stream.eq.${quote(stream)},idx.lt.${count})`).join(',')})`,
    });
    if (after) params.set('and', `(or(stream.gt.${quote(after.stream)},and(stream.eq.${quote(after.stream)},idx.gt.${after.idx})))`);
    const page = await supabaseFetch<LoadedLogEntryRow[]>(
      `/rest/v1/room_live_session_entries?${params.toString()}`,
      { method: 'GET', headers: { Prefer: 'return=representation' } },
    );
    if (!Array.isArray(page) || page.some((item) => !item || !counts.has(item.stream)
      || !Number.isSafeInteger(item.idx) || item.idx < 0 || item.idx >= counts.get(item.stream)!)) {
      return { ok: false, error: 'snapshot_log_entries_missing' };
    }
    loaded.push(...page);
    if (page.length < limit) break;
    const last = page[page.length - 1]!;
    if (after && last.stream === after.stream && last.idx <= after.idx) {
      return { ok: false, error: 'snapshot_log_entries_missing' };
    }
    after = last;
  }
  const byStream = new Map<string, Map<number, unknown>>();
  for (const item of loaded ?? []) {
    if (!item || typeof item.stream !== 'string' || typeof item.idx !== 'number') continue;
    let stream = byStream.get(item.stream);
    if (!stream) {
      stream = new Map();
      byStream.set(item.stream, stream);
    }
    stream.set(item.idx, item.entry);
  }
  const take = (stream: string, count: number): unknown[] | null => {
    const entries = byStream.get(stream);
    const out: unknown[] = [];
    for (let idx = 0; idx < count; idx += 1) {
      if (!entries?.has(idx)) return null;
      out.push(entries.get(idx));
    }
    return out;
  };
  const events = take(LIVE_SESSION_EVENTS_STREAM, eventCount);
  if (!events) return { ok: false, error: 'snapshot_log_entries_missing' };
  const ghostMoveLogs: Record<string, GhostMoveLogEntry[]> = {};
  for (const [seatId, count] of Object.entries(ghostCounts)) {
    const entries = take(`${GHOST_STREAM_PREFIX}${seatId}`, count);
    if (!entries) return { ok: false, error: 'snapshot_log_entries_missing' };
    ghostMoveLogs[seatId] = entries as GhostMoveLogEntry[];
  }
  row.events = events as RoomMatchEvent[];
  row.room_shell = { ...shell, ghostMoveLogs };
  return { ok: true };
}

export async function persistLiveRoomSessionNow(
  room: Room,
  roster: LiveRosterEntry[],
): Promise<boolean> {
  const roomCode = room.code.trim().toUpperCase();
  const inFlight = inFlightPersistByRoomCode.get(roomCode);
  if (inFlight) return inFlight;

  const persistPromise = (async () => {
    while (true) {
      // A room removed from the registry (aborted matchmaking room, cleanup) must never be written back.
      if (isLiveRoomDisposed(room)) return false;
      const commitFence = captureRoomDurabilityFence(room, room.durability.targetFence.commitId);
      const result = await persistLiveSessionForRoom(room, roster, commitFence);
      if (isLiveRoomDisposed(room)) {
        // The room was deleted while this write was in flight: do not mark durability or schedule a retry. A never-dealt
        // room's row is not a replay source (a dealt/terminal one may owe its completion), so drop what just landed.
        if (result.ok && !room.state && peekRoom(roomCode) === undefined) void deleteLiveRoomSession(roomCode);
        return false;
      }
      if (result.ok) {
        if (markRoomDurabilityPersistSuccess(room, commitFence)) {
          noteLiveSaveSuccess(roomCode);
          return true;
        }
        // The room changed while this write was in flight. Persist the newer
        // fence before reporting success to gameplay callers. Refresh the
        // target explicitly so an event appended after a scheduling hook can
        // never leave this loop retrying an obsolete fence forever.
        markRoomDurabilityPending(room);
        continue;
      }
      const marked = markRoomDurabilityPersistFailure(
        room,
        {
          status: result.status,
          error: result.error,
        },
        commitFence,
      );
      if (result.status === 'failed') {
        // A DB fence refusal is terminal for this process: never retry it.
        cancelLiveSaveRetry(roomCode);
      } else if (marked) {
        scheduleLiveSaveRetry(room, {
          attempt: () => persistLiveRoomSessionNow(room, resolveRosterForPersist(room)),
          isShuttingDown: () => persistenceShuttingDown,
          isRoomCurrent: (r) => {
            return peekRoom(r.code) === r;
          },
        });
      }
      return false;
    }
  })().finally(() => {
    if (inFlightPersistByRoomCode.get(roomCode) === persistPromise) {
      inFlightPersistByRoomCode.delete(roomCode);
    }
  });
  inFlightPersistByRoomCode.set(roomCode, persistPromise);
  return persistPromise;
}

export function getLiveRoomDurabilityState(room: Room) {
  return getRoomDurabilityState(room);
}

/**
 * Test-only: after flush, treat the room as not durably recoverable so
 * gameplay callers exercise mutate-then-rollback. Hard-blocked in production.
 */
let forceLiveRoomFlushUnrecoverableForTests = false;

export function setForceLiveRoomFlushUnrecoverableForTests(enabled: boolean): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('setForceLiveRoomFlushUnrecoverableForTests is blocked in production');
  }
  forceLiveRoomFlushUnrecoverableForTests = enabled;
}

export function isLiveRoomDurablyRecoverable(room: Room): boolean {
  if (forceLiveRoomFlushUnrecoverableForTests) return false;
  return isRoomDurablyRecoverable(room);
}

export function isLiveRoomPersistenceShuttingDown(): boolean {
  return persistenceShuttingDown;
}

export function setLiveRoomPersistenceShuttingDown(value: boolean): void {
  persistenceShuttingDown = value;
}

export function getPendingLiveRoomPersistenceRoomCodes(): string[] {
  return [...pendingPersistByRoomCode.keys()];
}

export function getInFlightLiveRoomPersistenceRoomCodes(): string[] {
  return [...inFlightPersistByRoomCode.keys()];
}

export function cancelScheduledLiveRoomPersistence(roomCode: string): void {
  const code = roomCode.trim().toUpperCase();
  const timer = flushTimersByRoomCode.get(code);
  if (timer) {
    clearTimeout(timer);
    flushTimersByRoomCode.delete(code);
  }
  pendingPersistByRoomCode.delete(code);
  cancelLiveSaveRetry(code);
}

/**
 * After a terminal archive: write game_over/abandoned to room_live_sessions, then delete.
 * Cancels any debounced playing-state persist first so it cannot race after delete.
 */
export type RoomArchiveGuard = {
  shouldFinalize(): boolean;
  restoreLiveSession(): Promise<void>;
};

export async function finalizeAndDeleteLiveRoomSession(
  room: Room,
  archiveStatus: 'completed' | 'abandoned',
  guard?: RoomArchiveGuard,
): Promise<void> {
  if (liveSessionsTableAvailable === false) return;

  if (guard && !guard.shouldFinalize()) return;
  cancelScheduledLiveRoomPersistence(room.code);
  if (refusesLiveSessionOverwrite(room)) return;

  const terminalStatus: RoomLiveSessionStatus =
    archiveStatus === 'completed' ? 'game_over' : 'abandoned';
  if (writerEpochWouldBlock()) await writerEpochInit;
  const row = buildLiveSessionRow(room, resolveRosterForPersist(room));
  row.status = terminalStatus;

  const result = await persistLiveSessionRowNow(row);
  if (!result.ok) return;

  // A terminal room that still owes its completion keeps its row: it is the only durable
  // replay source (restart-time sweep). Only a logged completion makes the row disposable.
  if (row.room_shell.completionPending === true) {
    log.info(
      { roomCode: room.code, matchId: room.matchId, status: terminalStatus },
      'terminal live session retained: completion not yet logged',
    );
    return;
  }

  if (guard && !guard.shouldFinalize()) {
    await guard.restoreLiveSession();
    return;
  }
  await deleteLiveRoomSession(room.code);
  // A reconnect can also arrive during the DELETE itself. Restore the latest
  // retained room before cleanup returns; do not leave a live room terminal.
  if (guard && !guard.shouldFinalize()) await guard.restoreLiveSession();
}

/** Debounced upsert — coalesces rapid state commits per room. */
export function schedulePersistLiveRoomSession(room: Room, roster: LiveRosterEntry[]): void {
  const roomCode = room.code.trim().toUpperCase();
  markRoomDurabilityPending(room);
  pendingPersistByRoomCode.set(roomCode, { room, roster });
  if (persistenceShuttingDown) return;

  const existingTimer = flushTimersByRoomCode.get(roomCode);
  if (existingTimer) return;

  const timer = setTimeout(() => {
    flushTimersByRoomCode.delete(roomCode);
    const pending = pendingPersistByRoomCode.get(roomCode);
    pendingPersistByRoomCode.delete(roomCode);
    if (!pending) return;
    void persistLiveRoomSessionNow(pending.room, pending.roster);
  }, LIVE_PERSIST_DEBOUNCE_MS);

  flushTimersByRoomCode.set(roomCode, timer);
}

export type FlushScheduledLiveRoomPersistenceResult = {
  failedRoomCodes?: string[];
  flushedRoomCodes: string[];
};

export async function flushScheduledLiveRoomPersistence(
  roomCode?: string,
): Promise<FlushScheduledLiveRoomPersistenceResult> {
  const codes = roomCode
    ? [roomCode.trim().toUpperCase()]
    : [...new Set([...pendingPersistByRoomCode.keys(), ...flushTimersByRoomCode.keys()])];

  const flushedRoomCodes: string[] = [];
  const failedRoomCodes: string[] = [];

  for (const code of codes) {
    const timer = flushTimersByRoomCode.get(code);
    if (timer) {
      clearTimeout(timer);
      flushTimersByRoomCode.delete(code);
    }
    const pending = pendingPersistByRoomCode.get(code);
    pendingPersistByRoomCode.delete(code);
    if (pending) {
      const ok = await persistLiveRoomSessionNow(pending.room, pending.roster);
      if (!ok) failedRoomCodes.push(code);
      flushedRoomCodes.push(code);
    }
  }

  return { flushedRoomCodes, failedRoomCodes };
}

export type FlushAllPendingLiveSessionsResult = {
  flushedRoomCodes: string[];
  awaitedInFlightRoomCodes: string[];
  timedOut: boolean;
  failedRoomCodes?: string[];
};

/**
 * Production shutdown flush: drain debounced pending writes and await in-flight upserts.
 * Safe to call multiple times; concurrent callers share one in-flight flush promise.
 */
export async function flushAllPendingLiveSessions(options?: {
  timeoutMs?: number;
}): Promise<FlushAllPendingLiveSessionsResult> {
  if (flushAllPendingInFlight) return flushAllPendingInFlight;

  const timeoutMs = options?.timeoutMs ?? DEFAULT_SHUTDOWN_FLUSH_TIMEOUT_MS;
  const wasShuttingDown = persistenceShuttingDown;
  persistenceShuttingDown = true;

  flushAllPendingInFlight = (async () => {
    const flushedRoomCodes: string[] = [];
    let timedOut = false;
    const failedRoomCodes: string[] = [];
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const flushWork = async (): Promise<string[]> => {
      const scheduled = await flushScheduledLiveRoomPersistence();
      flushedRoomCodes.push(...scheduled.flushedRoomCodes);
      failedRoomCodes.push(...(scheduled.failedRoomCodes ?? []));

      const inFlightCodes = [...inFlightPersistByRoomCode.keys()];
      const results = await Promise.all([...inFlightPersistByRoomCode.values()]);
      results.forEach((ok, i) => { if (!ok) failedRoomCodes.push(inFlightCodes[i]); });
      return inFlightCodes;
    };

    let awaitedInFlightRoomCodes: string[] = [];
    try {
      awaitedInFlightRoomCodes = await Promise.race([
        flushWork(),
        new Promise<string[]>((_, reject) => {
          timeout = setTimeout(() => reject(new Error('live_persist_flush_timeout')), timeoutMs);
        }),
      ]);
    } catch (error) {
      if (error instanceof Error && error.message === 'live_persist_flush_timeout') {
        timedOut = true;
        log.warn(
          {
            timeoutMs,
            pendingRoomCodes: getPendingLiveRoomPersistenceRoomCodes(),
            inFlightRoomCodes: getInFlightLiveRoomPersistenceRoomCodes(),
          },
          'room_live_sessions shutdown flush timed out',
        );
      } else {
        throw error;
      }
    }

    if (timeout) clearTimeout(timeout);
    return {
      failedRoomCodes: [...new Set(failedRoomCodes)],
      flushedRoomCodes: [...new Set(flushedRoomCodes)],
      awaitedInFlightRoomCodes,
      timedOut,
    };
  })().finally(() => {
    flushAllPendingInFlight = null;
    if (!wasShuttingDown) {
      persistenceShuttingDown = false;
    }
  });

  return flushAllPendingInFlight;
}

let flushAllPendingInFlight: Promise<FlushAllPendingLiveSessionsResult> | null = null;

export async function loadLiveRoomSession(roomCode: string): Promise<LoadLiveRoomSessionResult> {
  if (liveSessionsTableAvailable === false) {
    return {
      kind: 'persistence_unavailable',
      error: 'room_live_sessions table unavailable',
    };
  }

  const code = roomCode.trim().toUpperCase();
  try {
    const rows = await supabaseFetch<Array<Record<string, unknown>>>(
      `/rest/v1/room_live_sessions?select=*&room_code=eq.${encodeURIComponent(code)}&limit=1`,
      { method: 'GET', headers: { Prefer: 'return=representation' } },
    );
    liveSessionsTableAvailable = true;
    const raw = rows[0];
    if (!raw) return { kind: 'not_found' };
    const parsed = parseLiveSessionRow(raw);
    if (!parsed) {
      return { kind: 'snapshot_invalid', error: 'snapshot_parse_failed' };
    }
    rememberPersistedSession(parsed);
    if (parsed.room_shell.logStorage === 'entries') {
      const attached = await attachLogEntries(parsed);
      if (!attached.ok) return { kind: 'snapshot_invalid', error: attached.error };
    }
    return { kind: 'found', row: parsed };
  } catch (error) {
    if (isMissingRoomLiveSessionsTable(error)) {
      liveSessionsTableAvailable = false;
      return {
        kind: 'persistence_unavailable',
        error: error instanceof Error ? error.message : String(error),
      };
    }
    const errorMessage = error instanceof Error ? error.message : String(error);
    log.warn({ roomCode: code, error: errorMessage }, 'room_live_sessions load failed');
    return {
      kind: 'persistence_unavailable',
      error: errorMessage,
    };
  }
}

export async function deleteLiveRoomSession(roomCode: string): Promise<void> {
  if (liveSessionsTableAvailable === false) return;

  const code = roomCode.trim().toUpperCase();
  // Entries go with the row (on delete cascade).
  persistedLogLengthsByRoomCode.delete(code);
  knownPersistedSessionByRoomCode.delete(code);
  clearAlert(overwriteRefusalAlertKey(code));
  try {
    await supabaseFetch(
      `/rest/v1/room_live_sessions?room_code=eq.${encodeURIComponent(code)}`,
      { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
    );
    liveSessionsTableAvailable = true;
  } catch (error) {
    if (isMissingRoomLiveSessionsTable(error)) {
      liveSessionsTableAvailable = false;
      return;
    }
    log.warn(
      { roomCode: code, error: error instanceof Error ? error.message : String(error) },
      'room_live_sessions delete failed',
    );
  }
}

/** When this process last restored a room from the database (not when it was created live). Read by the post-restart action wait. */
const restoredAtMsByRoomCode = new Map<string, number>();

/** True when this process restored the room from the database within the last `withinMs`. */
export function roomWasRestoredWithin(roomCode: string, withinMs: number): boolean {
  const at = restoredAtMsByRoomCode.get(roomCode.trim().toUpperCase());
  return at !== undefined && Date.now() - at <= withinMs;
}

/**
 * Restart hydration contract for active gameplay rooms.
 * Returns explicit outcomes so callers can distinguish durable gameplay restore,
 * shell-only state, absence, stale/invalid snapshot, and persistence outage.
 */
export async function ensureRoomHydrated(
  roomCode: string,
  options: EnsureRoomHydratedOptions = {},
): Promise<ActiveRoomHydrationResult> {
  const code = roomCode.trim().toUpperCase();
  const expectedMatchId = options.expectedTournamentMatchId;
  // Concurrent hydrations share one attempt only when they expect the same thing.
  const inFlightKey = expectedMatchId ? `${code}|${expectedMatchId}` : code;
  const existing = peekRoom(code);
  if (existing) {
    return {
      kind: 'already_in_memory',
      room: existing,
      restoredRoster: [],
      durabilityRecoverable: isRoomDurablyRecoverable(existing),
    };
  }

  const inFlight = inFlightHydrationByRoomCode.get(inFlightKey);
  if (inFlight) return inFlight;

  const hydrationPromise = (async (): Promise<ActiveRoomHydrationResult> => {
    const result = await runLiveRoomHydration(code, expectedMatchId);
    emitMpAuthorityHydrationResult(code, result);
    return result;
  })().finally(() => {
    if (inFlightHydrationByRoomCode.get(inFlightKey) === hydrationPromise) {
      inFlightHydrationByRoomCode.delete(inFlightKey);
    }
  });

  inFlightHydrationByRoomCode.set(inFlightKey, hydrationPromise);
  return hydrationPromise;
}

async function runLiveRoomHydration(code: string, expectedMatchId?: string): Promise<ActiveRoomHydrationResult> {
    const loaded = await loadLiveRoomSession(code);
    if (loaded.kind === 'not_found') {
      return { kind: 'not_found' };
    }
    if (loaded.kind === 'persistence_unavailable') {
      return {
        kind: 'persistence_unavailable',
        error: loaded.error,
      };
    }
    if (loaded.kind === 'snapshot_invalid') {
      return {
        kind: 'snapshot_invalid',
        error: loaded.error,
      };
    }

    // Identity before publication: another tournament match's session is
    // refused here, before applyLiveSessionRow creates (publishes) a room.
    const storedMatchId = loaded.row.scheduled_tournament_match_id;
    if (expectedMatchId && storedMatchId && storedMatchId !== expectedMatchId) {
      return { kind: 'foreign_tournament_session', error: 'tournament_room_session_mismatch', storedMatchId };
    }

    const validation = validateLiveRoomHydrationRow(code, loaded.row);
    if (!validation.ok) {
      if (validation.kind === 'shell_only') {
        return { kind: 'shell_only' };
      }
      if (validation.kind === 'snapshot_freshness_unknown') {
        return {
          kind: 'snapshot_freshness_unknown',
          error: validation.error,
        };
      }
      return {
        kind: validation.kind,
        error: validation.error,
      };
    }

    const applied = applyLiveSessionRow(loaded.row);
    if (!applied) {
      return { kind: 'snapshot_invalid', error: 'snapshot_apply_failed' };
    }
    if (loaded.row.room_shell.logStorage === 'entries') {
      // The database already holds exactly these entries; write only new ones.
      persistedLogLengthsByRoomCode.set(code, confirmedLogsForRoom(applied.room));
    }

    try {
      // Supplement shell-embedded receipts with dedicated table rows (if migrated).
      const dbReceipts = await loadRoomCommandReceiptsForRoom(code);
      if (dbReceipts.length > 0) {
        const restored = hydrateGameActionReceiptsForRoom(code, dbReceipts);
        if (restored > 0) {
          emitMpAuthorityFunnel('private_receipts_hydrated', {
            roomCode: code,
            extra: { restored, source: 'room_command_receipts' },
          });
        }
      }
      restoredAtMsByRoomCode.set(code, Date.now());
      return {
        kind: 'hydrated',
        room: applied.room,
        restoredRoster: applied.restoredRoster,
        durabilityRecoverable: true,
      };
    } catch (error) {
      deleteRoom(code);
      return {
        kind: 'snapshot_invalid',
        error: error instanceof Error ? error.message : String(error),
      };
    }
}

/** Test-only reset for debounce timers and table-availability cache. */
export function resetLiveRoomPersistenceForTests(): void {
  forceLiveRoomFlushUnrecoverableForTests = false;
  for (const timer of flushTimersByRoomCode.values()) {
    clearTimeout(timer);
  }
  flushTimersByRoomCode.clear();
  cancelAllLiveSaveRetries();
  pendingPersistByRoomCode.clear();
  inFlightPersistByRoomCode.clear();
  inFlightHydrationByRoomCode.clear();
  flushAllPendingInFlight = null;
  persistenceShuttingDown = false;
  liveSessionsTableAvailable = null;
  rosterResolver = null;
  persistedLogLengthsByRoomCode.clear();
  knownPersistedSessionByRoomCode.clear();
  logEntriesUnavailableUntilMs = 0;
  writerEpoch = null;
  writerEpochInit = null;
  writerEpochOutcome = null;
  writerEpochAttempts = 0;
  writerEpochLastError = undefined;
  restoreIntentRoomCodes.clear();
}
