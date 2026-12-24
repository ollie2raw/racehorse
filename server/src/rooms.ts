import { clearSpectatorFrames } from './spectator/spectatorDelay';
import { assertReservationNotExpiring } from './matchmaking/reservationExpiryState';
import { usesFastHandBoundary } from './multiplayer/handBoundaryFast';
import { GameState, Config, PlacementPosition, Move, Tile, BoardState } from './game/types';
import type { RoomGameActionPayload } from '@racehorse/game-core';
import { assertTileCountInvariant, assertValidGameState } from './game/invariants';
import { randomDeck } from './multiplayer/randomDeck';
import { withRoomGameplayLock } from './multiplayer/roomGameplayLock';
import type { Server } from 'socket.io';
import {
  createInitialState,
  startNewHand,
  drawOne,
  applyMove,
  finalizeMandatoryAutoPasses,
  getLegalMoves,
  getOpenEnds,
  canDraw,
} from './game/engine';
import { drawAudit } from './multiplayer/drawAudit';
import { ServerPregameDrawState, initMultiplayerPregameDraw } from './multiplayer/preGameDraw';
import { computePlayScore, simulatePlacement } from './game/scoring';
import type { GhostMoveLogEntry } from './ghost/service';
import {
  appendRoomEvent,
  createRoomEventState,
  getRoomEventMeta,
  getRoomEventSnapshot,
  resetRoomEventLog,
  type RoomMatchEvent,
} from './roomEvents';
import {
  createInitialRoomDurabilityState,
  type RoomDurabilityState,
} from './multiplayer/roomDurability';
import { flushScheduledLiveRoomPersistence, isLiveRoomDurablyRecoverable } from './multiplayer/roomLivePersistence';
import { cancelAllLiveSaveRetries, cancelLiveSaveRetry, markLiveRoomDisposed } from './multiplayer/liveSaveRetry';
import { assertRoomDurabilityOperationAllowed } from './multiplayer/roomDurabilityPolicy';
import { emitMpAuthorityFunnel, resolveMpAuthoritySourceType } from './multiplayer/mpAuthorityTelemetry';
import type { RankingOutcome } from './multiplayer/rankingOutcome';
import { childLogger } from './logger';

const log = childLogger('rooms');

export type RoomCode = string;

/** Server-side extensions to the game-core Config that are only meaningful in room context. */
export interface RoomConfig extends Partial<Config> {
  fritzTier?: string;
  tournamentId?: string;
  tournamentMatchId?: string;
  tournamentMode?: string;
  /**
   * Opt-in escape hatch for spectating a private room (HARDENING_PLAN MP-G3).
   * Unset/false ⇒ private rooms are not spectatable. There is no UI to set this
   * yet — it exists so the future "allow spectators" toggle is a one-line change.
   */
  spectatable?: boolean;
}

export type LeadTracker = {
  aId: string;
  bId: string;
  maxLeadA: number;
  maxLeadB: number;
};

export type Room = {
  code: RoomCode;
  /** Stable `playerSeatId` values in engine seat order (never socket ids). */
  players: string[];
  state: GameState | null; // null until game started
  config: RoomConfig;
  asyncStateVersion: number;
  /** `playerSeatId` values ready for the next hand. */
  nextHandReady: Set<string>;
  /** `playerSeatId` values ready for rematch. */
  rematchReady: Set<string>;
  /** `playerSeatId` values that have acked listeners ready before the first deal is broadcast. */
  matchStartReady: Set<string>;
  lastHandEndedNotifiedHand: number | null;
  lastHandEndedAtMs: number | null;
  lastBroadcastScores: Record<string, number>;
  ghostMoveLogs: Record<string, GhostMoveLogEntry[]>;
  ghostTurnIndex: number;
  matchId: string;
  matchLogged: boolean;
  /**
   * In-flight game-over persist for the current match.
   * Resolves to succeeded|failed after bounded retries (await before rematch).
   */
  activeGameOverPersist?: Promise<'succeeded' | 'failed'>;
  /** Tracks whether durable game-over side effects finished (or gave up). */
  gameOverPersistStatus?: 'idle' | 'pending' | 'succeeded' | 'failed';
  leadTracker: LeadTracker | null;
  eventLogVersion: 1;
  eventSequence: number;
  events: RoomMatchEvent[];
  /** Set when room was created via matchmaking queue; used to update matchmaking_matches on game-end. */
  matchmakingMatchId?: string;
  /**
   * Matchmaking seat ACL (M4): the userIds of the two players this quick match
   * was created for. Present only on matchmaking rooms; when present, only
   * these identities may attach to the room shell.
   */
  matchmakingParticipantUserIds?: string[];
  /** Set when the room is a scheduled-tournament match; used to advance the bracket on game-end. */
  scheduledTournamentMatchId?: string;
  /** Parent tournament id (denormalized for cheap lookups during game-over). */
  scheduledTournamentId?: string;
  /** Fritz strength tier for synthetic scheduled-tournament bot seats. */
  scheduledTournamentBotTier?: 'standard' | 'elite' | 'master';
  /** Tournament id (user id or Fritz id) of the player who starts hand 1 (tournamentStarter.ts). */
  scheduledTournamentStarterUserId?: string;
  /** Terminal intentional leave marker; abandoned rooms are not recoverable. */
  abandonedAt?: string;
  abandonedByUserId?: string | null;
  abandonedWinnerUserId?: string | null;
  abandonedReason?: 'forfeit' | 'abandon';
  /**
   * Why a forfeit was latched (rating treatment depends on it). Set in the same
   * synchronous step as `abandonedAt` so every snapshot that says abandoned also
   * carries the treatment a restart-time replay needs.
   */
  abandonedForfeitReason?: 'manual' | 'disconnect_timeout' | 'missed_turns';
  /**
   * Tournament forfeit → applyMatchResult durability (G2).
   * `abandonedAt` is latched only after apply succeeds. pending/failed block
   * gameplay without pretending the bracket advanced.
   */
  tournamentForfeitApplyStatus?: 'idle' | 'pending' | 'succeeded' | 'failed';
  /** In-process, never persisted: who owns this match's single terminal outcome (see multiplayer/terminalOutcomeClaim.ts). Keyed by matchId. */
  terminalOutcomeClaim?: import('./multiplayer/terminalOutcomeClaim').TerminalOutcomeClaim;
  /** One-shot metadata for the next `state:update` after resolving forced-draw steps (cleared after emit). */
  pendingForcedDrawBroadcast?: { playerId: string; count: number };
  /** One-shot: socket ids that auto-passed this resolution (cleared after `state:update`). */
  pendingAutoPassNotice?: string[];
  preGameDraw?: ServerPregameDrawState | null;
  preGameDrawTimer?: NodeJS.Timeout | null;
  disconnectExpiries?: Record<string, number>;
  /** Active tile pool size when pre-game draw eliminated tiles (default: full double-6 set). */
  activeTileSetSize?: number;
  durability: RoomDurabilityState;
  /** Written at game-over ranking time; copied into `room_match_logs.summary.rankingOutcome`. */
  rankingOutcome?: RankingOutcome;
};

export type DrawAnimationStep = {
  tile: Tile;
  boneyardCount: number;
  drawerHandCount: number;
};

type ResolveDrawUntilPlayableResult = {
  state: GameState;
  animationSteps: DrawAnimationStep[];
  stoppedReason: 'playable' | 'locked_pass';
  passed: boolean;
};

export type ActResult = {
  room: Room;
  forcedDrawAnimation?: {
    playerId: string;
    sequence: number;
    steps: DrawAnimationStep[];
    stoppedReason: 'playable' | 'locked_pass' | 'locked_no_pass';
    finalState: GameState;
  };
};

/**
 * Full room memory restored after a failed durable commit (game:action + hand lifecycle).
 * `state` may be null (e.g. pre-startGame lobby).
 */
export type RoomLifecycleSnapshot = {
  state: GameState | null;
  ghostMoveLogs: Record<string, GhostMoveLogEntry[]>;
  ghostTurnIndex: number;
  eventSequence: number;
  events: RoomMatchEvent[];
  pendingAutoPassNotice?: string[];
  pendingForcedDrawBroadcast?: { playerId: string; count: number };
  asyncStateVersion: number;
  nextHandReady: string[];
  rematchReady: string[];
  matchStartReady: string[];
  lastHandEndedNotifiedHand: number | null;
  lastHandEndedAtMs: number | null;
  lastBroadcastScores: Record<string, number>;
  preGameDraw: ServerPregameDrawState | null;
  activeTileSetSize?: number;
};

/** In-memory gameplay fields restored after a failed durable commit (disconnect auto-act / game:action). */
export type RoomGameplaySnapshot = RoomLifecycleSnapshot & { state: GameState };

const rooms = new Map<RoomCode, Room>();
const nextHandStartsByRoom = new Map<RoomCode, Promise<Room>>();

let liveRoomPersistHook: ((room: Room) => void) | null = null;

/** Actor-facing copy when hand lifecycle mutates memory but cannot be proven durable. */
export const HAND_LIFECYCLE_PERSIST_RETRY_MESSAGE =
  "Hand update couldn't be saved — try again.";

/** Thrown after rollback when flush is ambiguous / not durably recoverable. */
export class RoomLifecyclePersistUncertainError extends Error {
  readonly uncertain = true as const;

  constructor(message: string = HAND_LIFECYCLE_PERSIST_RETRY_MESSAGE) {
    super(message);
    this.name = 'RoomLifecyclePersistUncertainError';
  }
}

export function isRoomLifecyclePersistUncertainError(
  err: unknown,
): err is RoomLifecyclePersistUncertainError {
  return err instanceof RoomLifecyclePersistUncertainError;
}

/** Registered from `initRoomSession` to avoid a static import cycle with live persistence. */
/** Called once a game state has been created for a room (the pre-game draw, or the deal). Wired by initRoomSession. */
let gameStateCreatedHook: ((room: Room, io: Server) => void) | null = null;

export function registerGameStateCreatedHook(hook: ((room: Room, io: Server) => void) | null): void {
  gameStateCreatedHook = hook;
}

function notifyGameStateCreated(room: Room, io: Server): void {
  try {
    gameStateCreatedHook?.(room, io);
  } catch (err) {
    log.warn({ roomCode: room.code, err: err instanceof Error ? err.message : err }, 'game-state-created hook failed');
  }
}

export function registerLiveRoomPersistHook(hook: (room: Room) => void): void {
  liveRoomPersistHook = hook;
}

/** Test-only reset. */
export function resetLiveRoomPersistHookForTests(): void {
  liveRoomPersistHook = null;
}

function notifyLiveRoomStateCommitted(room: Room): void {
  liveRoomPersistHook?.(room);
}

export function captureRoomLifecycleSnapshot(room: Room): RoomLifecycleSnapshot {
  return {
    state: room.state ? (structuredClone(room.state) as GameState) : null,
    ghostMoveLogs: structuredClone(room.ghostMoveLogs),
    ghostTurnIndex: room.ghostTurnIndex,
    eventSequence: room.eventSequence,
    events: structuredClone(room.events),
    pendingAutoPassNotice: room.pendingAutoPassNotice
      ? [...room.pendingAutoPassNotice]
      : undefined,
    pendingForcedDrawBroadcast: room.pendingForcedDrawBroadcast
      ? { ...room.pendingForcedDrawBroadcast }
      : undefined,
    asyncStateVersion: room.asyncStateVersion,
    nextHandReady: [...room.nextHandReady],
    rematchReady: [...room.rematchReady],
    matchStartReady: [...room.matchStartReady],
    lastHandEndedNotifiedHand: room.lastHandEndedNotifiedHand,
    lastHandEndedAtMs: room.lastHandEndedAtMs,
    lastBroadcastScores: { ...room.lastBroadcastScores },
    preGameDraw: room.preGameDraw
      ? (structuredClone(room.preGameDraw) as ServerPregameDrawState)
      : null,
    activeTileSetSize: room.activeTileSetSize,
  };
}

export function captureRoomGameplaySnapshot(room: Room): RoomGameplaySnapshot | null {
  if (!room.state) return null;
  return captureRoomLifecycleSnapshot(room) as RoomGameplaySnapshot;
}

/** Restore pre-mutation memory and re-notify the live-session persist hook. */
export function rollbackRoomLifecycleCommit(
  room: Room,
  snapshot: RoomLifecycleSnapshot,
): void {
  if (room.preGameDrawTimer) {
    clearTimeout(room.preGameDrawTimer);
    room.preGameDrawTimer = null;
  }
  room.state = snapshot.state ? (structuredClone(snapshot.state) as GameState) : null;
  room.ghostMoveLogs = structuredClone(snapshot.ghostMoveLogs);
  room.ghostTurnIndex = snapshot.ghostTurnIndex;
  room.eventSequence = snapshot.eventSequence;
  room.events = structuredClone(snapshot.events);
  room.pendingAutoPassNotice = snapshot.pendingAutoPassNotice
    ? [...snapshot.pendingAutoPassNotice]
    : undefined;
  room.pendingForcedDrawBroadcast = snapshot.pendingForcedDrawBroadcast
    ? { ...snapshot.pendingForcedDrawBroadcast }
    : undefined;
  room.asyncStateVersion = snapshot.asyncStateVersion;
  room.nextHandReady = new Set(snapshot.nextHandReady);
  room.rematchReady = new Set(snapshot.rematchReady);
  room.matchStartReady = new Set(snapshot.matchStartReady);
  room.lastHandEndedNotifiedHand = snapshot.lastHandEndedNotifiedHand;
  room.lastHandEndedAtMs = snapshot.lastHandEndedAtMs;
  room.lastBroadcastScores = { ...snapshot.lastBroadcastScores };
  room.preGameDraw = snapshot.preGameDraw
    ? (structuredClone(snapshot.preGameDraw) as ServerPregameDrawState)
    : null;
  if (snapshot.activeTileSetSize !== undefined) {
    room.activeTileSetSize = snapshot.activeTileSetSize;
  } else {
    delete room.activeTileSetSize;
  }
  notifyLiveRoomStateCommitted(room);
}

/** Restore pre-act memory and re-notify the live-session persist hook with the rolled-back room. */
export function rollbackRoomGameplayCommit(room: Room, snapshot: RoomGameplaySnapshot): void {
  rollbackRoomLifecycleCommit(room, snapshot);
}

/**
 * After in-memory mutation: schedule persist, flush, and roll back + throw uncertain
 * when durability cannot be proven (same contract as game:action).
 */
async function commitLifecycleAfterMutate(
  room: Room,
  snapshot: RoomLifecycleSnapshot,
): Promise<void> {
  notifyLiveRoomStateCommitted(room);
  await flushScheduledLiveRoomPersistence(room.code);
  if (!isLiveRoomDurablyRecoverable(room)) {
    rollbackRoomLifecycleCommit(room, snapshot);
    throw new RoomLifecyclePersistUncertainError();
  }
}
/**
 * A ready mark's commit. Normally the mark is persisted and proven durable here, before the ack. With MP_HAND_BOUNDARY_FAST
 * (never for a scheduled-tournament room) it only takes the normal debounced persist: the new-hand write that follows
 * is a whole-room snapshot and carries the marks, and a mark the persist loses is simply sent again by its player.
 */
async function commitReadyMark(room: Room, snapshot: RoomLifecycleSnapshot): Promise<void> {
  if (usesFastHandBoundary(room)) {
    notifyLiveRoomStateCommitted(room);
    return;
  }
  await commitLifecycleAfterMutate(room, snapshot);
}

/**
 * The new-hand gate. With MP_HAND_BOUNDARY_FAST a `degraded` room (a debounced ready-mark write failed) may still start
 * the hand: the start is itself a write that is proven durable before anything is broadcast (commitLifecycleAfterMutate
 * rolls back and reports uncertain otherwise), and it is how the room gets healthy again. A `failed` room (a database
 * fence refused the room) is never let through.
 */
export function assertNewHandAllowed(room: Room): void {
  if (usesFastHandBoundary(room) && room.durability.status === 'degraded') return;
  assertRoomDurabilityOperationAllowed(room, 'new_hand');
}

const MIN_HAND_OVER_MS = 2500;
const MP_DEBUG =
  process.env.NODE_ENV !== 'production' ||
  process.env.MP_DEBUG === '1' ||
  process.env.DEBUG_MP === '1';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function logMpDebug(scope: string, payload: Record<string, unknown>): void {
  if (!MP_DEBUG) return;
  log.info(payload, scope);
}

function normalizeTileKey(tile: Tile): string {
  const low = Math.min(tile.low, tile.high);
  const high = Math.max(tile.low, tile.high);
  return `${low}|${high}`;
}

function serializeGhostBoardState(board: BoardState | null): string {
  if (!board) return 'board:empty';
  return JSON.stringify({
    mainLine: board.mainLine.map((placed) => ({
      tile: [placed.tile.low, placed.tile.high],
      orientation: placed.orientation,
    })),
    leftEnd: board.leftEnd,
    rightEnd: board.rightEnd,
    leftEndIsDouble: board.leftEndIsDouble,
    rightEndIsDouble: board.rightEndIsDouble,
    hubs: board.hubDoubles.map((hub, hubIndex) => ({
      hubId: hub.hubId ?? hub.tileIndex ?? hubIndex,
      laneType: hub.laneType ?? null,
      laneRef: hub.laneRef ?? null,
      branchDepth: hub.branchDepth ?? null,
      tileIndex: hub.tileIndex,
      mainlineIndex: hub.mainlineIndex ?? null,
      hubValue: hub.hubValue,
      leftSideFilled: Boolean(hub.leftSideFilled),
      rightSideFilled: Boolean(hub.rightSideFilled),
      isCrossed: Boolean(hub.isCrossed),
      branches: hub.branches.map((branch) =>
        branch
          ? {
              openEnd: branch.openEnd,
              openEndIsDouble: branch.openEndIsDouble,
              tiles: branch.tiles.map((placed) => ({
                tile: [placed.tile.low, placed.tile.high],
                orientation: placed.orientation,
              })),
            }
          : null,
      ),
    })),
  });
}

function appendGhostMove(room: Room, playerSeatId: string, entry: GhostMoveLogEntry): void {
  room.ghostMoveLogs[playerSeatId] = [...(room.ghostMoveLogs[playerSeatId] ?? []), entry];
}

type GhostDrawAnimationStep = {
  tile: Tile;
  boneyardCount: number;
  drawerHandCount: number;
};

function appendGhostDrawSteps(
  room: Room,
  playerSeatId: string,
  params: {
    handNumber: number;
    board: GameState['board'];
    animationSteps: GhostDrawAnimationStep[];
    handAtStart: Tile[];
    forcedDraw: boolean;
  },
): void {
  if (params.animationSteps.length === 0) return;

  let handKeys = params.handAtStart.map(normalizeTileKey);
  const boardSnapshot = serializeGhostBoardState(params.board);

  for (const step of params.animationSteps) {
    appendGhostMove(room, playerSeatId, {
      turn: currentGhostTurn(room),
      hand_number: params.handNumber,
      actor: 'you',
      board_state: boardSnapshot,
      tile_played: null,
      branch: 'draw',
      hand_before: [...handKeys],
      score_delta: 0,
      forced_draw: params.forcedDraw,
      drawn_tile: normalizeTileKey(step.tile),
    });
    room.ghostTurnIndex += 1;
    handKeys = [...handKeys, normalizeTileKey(step.tile)];
  }
}

function currentGhostTurn(room: Room): number {
  return room.ghostTurnIndex + 1;
}

function makeCode(len = 5): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < len; i++) {
    s += chars[Math.floor(Math.random() * chars.length)];
  }
  return s;
}

export function createRoom(hostPlayerSeatId: string, config: RoomConfig = {}): Room {
  let code = makeCode();
  while (rooms.has(code)) code = makeCode();
  const eventState = createRoomEventState();

  const room: Room = {
    code,
    players: [hostPlayerSeatId],
    state: null,
    config,
    asyncStateVersion: 0,
    nextHandReady: new Set<string>(),
    rematchReady: new Set<string>(),
    matchStartReady: new Set<string>(),
    lastHandEndedNotifiedHand: null,
    lastHandEndedAtMs: null,
    lastBroadcastScores: {},
    ghostMoveLogs: {},
    ghostTurnIndex: 0,
    matchLogged: false,
    leadTracker: null,
    abandonedAt: undefined,
    abandonedByUserId: null,
    abandonedWinnerUserId: null,
    abandonedReason: undefined,
    disconnectExpiries: {},
    ...eventState,
    durability: createInitialRoomDurabilityState({
      asyncStateVersion: 0,
      state: null,
      eventSequence: eventState.eventSequence,
    }),
  };
  appendRoomEvent(room, {
    type: 'room_created',
    payload: {
      hostPlayerSeatId,
      config,
    },
  });

  rooms.set(code, room);
  notifyLiveRoomStateCommitted(room);
  emitMpAuthorityFunnel('private_lobby_created', {
    roomCode: code,
    seatId: hostPlayerSeatId,
    sourceType: resolveMpAuthoritySourceType(room),
  });
  return room;
}

/** A fully-formed empty room that is NOT registered in the room map and emits no events. */
export function createDetachedRoom(code: string, config: Partial<Config> = {}): Room {
  const normalizedCode = code.trim().toUpperCase();
  if (!normalizedCode) {
    throw new Error('Room code is required.');
  }
  const eventState = createRoomEventState();
  return {
    code: normalizedCode,
    players: [],
    state: null,
    config,
    asyncStateVersion: 0,
    nextHandReady: new Set<string>(),
    rematchReady: new Set<string>(),
    matchStartReady: new Set<string>(),
    lastHandEndedNotifiedHand: null,
    lastHandEndedAtMs: null,
    lastBroadcastScores: {},
    ghostMoveLogs: {},
    ghostTurnIndex: 0,
    matchLogged: false,
    leadTracker: null,
    disconnectExpiries: {},
    ...eventState,
    durability: createInitialRoomDurabilityState({
      asyncStateVersion: 0,
      state: null,
      eventSequence: eventState.eventSequence,
    }),
  };
}

export function createReservedRoom(code: string, config: Partial<Config> = {}): Room {
  const normalizedCode = code.trim().toUpperCase();
  if (!normalizedCode) {
    throw new Error('Room code is required.');
  }
  if (rooms.has(normalizedCode)) {
    return rooms.get(normalizedCode)!;
  }
  const room = createDetachedRoom(normalizedCode, config);
  appendRoomEvent(room, {
    type: 'room_created',
    payload: {
      reserved: true,
      config,
    },
  });

  rooms.set(normalizedCode, room);
  notifyLiveRoomStateCommitted(room);
  return room;
}

export function joinRoom(code: string, playerSeatId: string): Room {
  assertReservationNotExpiring(code);
  const room = rooms.get(code);
  if (!room) throw new Error('Room not found.');
  assertRoomNotAbandonedOrForfeitBlocked(room);

  if (!room.players.includes(playerSeatId)) {
    if (room.players.length >= 2) {
      throw new Error('Room is full (v1 supports 2 players).');
    }
    room.players.push(playerSeatId);
  }

  return room;
}

export function peekRoom(code: string): Room | undefined {
  const key = String(code ?? '').trim().toUpperCase();
  if (!key) return undefined;
  return rooms.get(key);
}

export function getRoom(code: string): Room {
  const room = peekRoom(code);
  if (!room) throw new Error('Room not found.');
  return room;
}

/** True while tournament forfeit apply is in flight or gave up without latching abandonedAt. */
export function isTournamentForfeitApplyBlocking(room: Room): boolean {
  const status = room.tournamentForfeitApplyStatus;
  return status === 'pending' || status === 'failed';
}

function assertRoomNotAbandonedOrForfeitBlocked(room: Room): void {
  if (room.abandonedAt) {
    throw new Error('match_abandoned');
  }
  if (room.tournamentForfeitApplyStatus === 'pending') {
    throw new Error('tournament_forfeit_pending');
  }
  if (room.tournamentForfeitApplyStatus === 'failed') {
    throw new Error('tournament_forfeit_failed');
  }
}

/** In-process stats for ops/debug endpoints (lost on process restart). */
export function getRoomRuntimeStats(): { roomCount: number; gamesInProgress: number } {
  let gamesInProgress = 0;
  for (const r of rooms.values()) {
    if (r.state && !r.state.gameOver) gamesInProgress += 1;
  }
  return { roomCount: rooms.size, gamesInProgress };
}

/** Codes of every room this process holds in memory. */
export function listRoomCodes(): string[] {
  return [...rooms.keys()];
}

export function deleteRoom(code: string): boolean {
  const existing = rooms.get(code);
  if (existing) markLiveRoomDisposed(existing);
  cancelLiveSaveRetry(code);
  clearSpectatorFrames(code);
  return rooms.delete(code);
}

/** Clears in-memory room state between vitest cases (test environments only). */
export function resetRoomRuntimeForTests(): void {
  cancelAllLiveSaveRetries();
  rooms.clear();
  nextHandStartsByRoom.clear();
}

function appendResolutionEvents(room: Room, previousState: GameState, actorSocketId: string): void {
  if (!room.state) return;
  if (!previousState.handOver && room.state.handOver) {
    room.lastHandEndedAtMs = Date.now();
    appendRoomEvent(room, {
      type: 'hand_ended',
      actorSocketId,
      payload: {
        handNumber: room.state.handNumber,
        winnerId: room.state.winnerId,
        gameOver: room.state.gameOver,
        scores: Object.fromEntries(
          room.state.playerIds.map((playerId) => [playerId, room.state?.players[playerId]?.score ?? 0]),
        ),
      },
    });
  }
  if (!previousState.gameOver && room.state.gameOver) {
    appendRoomEvent(room, {
      type: 'match_ended',
      actorSocketId,
      payload: {
        winnerId: room.state.winnerId,
        handNumber: room.state.handNumber,
        scores: Object.fromEntries(
          room.state.playerIds.map((playerId) => [playerId, room.state?.players[playerId]?.score ?? 0]),
        ),
      },
    });
  }
}

/** Draw chain entered only when the player cannot play; continues until playable or blocked. */
function resolveDrawUntilPlayableAtomically(
  state: GameState,
  playerId: string,
): ResolveDrawUntilPlayableResult {
  if (getLegalMoves(state, playerId).some((move) => move.type === 'play')) {
    throw new Error('Cannot draw while a legal play is available.');
  }

  let current = state;
  const animationSteps: DrawAnimationStep[] = [];

  while (getLegalMoves(current, playerId).every((move) => move.type !== 'play')) {
    const step = drawOne(current, playerId);
    if (!step.drew) {
      const passed = applyMove(current, playerId, { type: 'pass' }).state;
      return {
        state: passed,
        animationSteps,
        stoppedReason: 'locked_pass',
        passed: true,
      };
    }

    current = step.state;
    animationSteps.push({
      tile: step.drew,
      boneyardCount: current.boneyard.length,
      drawerHandCount: current.players[playerId]?.hand.length ?? 0,
    });

    if (getLegalMoves(current, playerId).some((move) => move.type === 'play')) {
      return {
        state: current,
        animationSteps,
        stoppedReason: 'playable',
        passed: false,
      };
    }
  }

  return {
    state: current,
    animationSteps,
    stoppedReason: 'playable',
    passed: false,
  };
}

type ResolveForcedDrawResult = {
  state: GameState;
  animationSteps: DrawAnimationStep[];
  stoppedReason: 'playable' | 'locked_pass' | 'locked_no_pass';
};

/**
 * Builds forced-draw animation metadata for a MOVE whose `applyMove` result already
 * resolved the full recovery chain (and optional auto-pass). Does not mutate state.
 */
function resolveForcedDrawAtomically(
  stateBeforeMove: GameState,
  stateAfterMove: GameState,
  playerId: string,
  forcedTile: Tile,
): ResolveForcedDrawResult {
  const drawnCount = Math.max(0, stateBeforeMove.boneyard.length - stateAfterMove.boneyard.length);
  const drawnTiles = stateBeforeMove.boneyard.slice(0, drawnCount);
  if (drawnTiles.length === 0) {
    drawnTiles.push(forcedTile);
  }

  const handBeforePlay = stateBeforeMove.players[playerId]?.hand.length ?? 0;
  const animationSteps: DrawAnimationStep[] = drawnTiles.map((tile, index) => ({
    tile,
    boneyardCount: stateBeforeMove.boneyard.length - (index + 1),
    drawerHandCount: Math.max(0, handBeforePlay - 1) + (index + 1),
  }));

  const stillTheirTurn = stateAfterMove.playerIds[stateAfterMove.currentPlayerIndex] === playerId;
  // The chain can end in a locked-boneyard pass that hands the turn on; legal
  // moves only exist (and getLegalMoves only answers) for the player to move.
  const playable = stillTheirTurn && getLegalMoves(stateAfterMove, playerId).some((move) => move.type === 'play');
  const stoppedReason: ResolveForcedDrawResult['stoppedReason'] = playable
    ? 'playable'
    : stillTheirTurn
      ? 'locked_no_pass'
      : 'locked_pass';

  return { state: stateAfterMove, animationSteps, stoppedReason };
}

export function isPregameDrawEligible(room: Room): boolean {
  if (room.config.skipPregameDraw) return false;
  const tilesPerPlayer = room.config.tilesPerPlayer ?? 7;
  return tilesPerPlayer === 7;
}

export function createPreGameDrawShellMatch(players: string[], config?: Partial<Config>): GameState {
  const state0 = createInitialState(players, config);
  return {
    ...state0,
    handOver: true,
  };
}

export async function initiatePregameDrawOrStartUnlocked(
  code: string,
  io: Server,
  /** `startingPlayerId` applies only when the room skips the pre-game draw. */
  options: { allowRestart?: boolean; startingPlayerId?: string } = {},
): Promise<Room> {
  const room = getRoom(code);
  assertRoomDurabilityOperationAllowed(room, 'match_start');
  // Coalesce concurrent starts: second waiter after the first committed must not re-deal.
  if (room.state && !options.allowRestart) {
    return room;
  }
  if (!isPregameDrawEligible(room)) {
    return startGameUnlocked(code, io, options);
  }

  const snapshot = captureRoomLifecycleSnapshot(room);
  try {
    if (room.preGameDrawTimer) {
      clearTimeout(room.preGameDrawTimer);
      room.preGameDrawTimer = null;
    }

    room.preGameDraw = initMultiplayerPregameDraw(room.players);
    room.state = createPreGameDrawShellMatch(room.players, room.config);
    room.matchStartReady.clear();
    room.rematchReady.clear();
    room.nextHandReady.clear();

    await commitLifecycleAfterMutate(room, snapshot);
    notifyGameStateCreated(room, io);
    return room;
  } catch (err) {
    if (!isRoomLifecyclePersistUncertainError(err)) {
      rollbackRoomLifecycleCommit(room, snapshot);
    }
    throw err;
  }
}

/**
 * Match start / pregame entry. Serialized per room via the gameplay lock so
 * concurrent ready/start signals cannot double-deal (M3).
 */
export async function initiatePregameDrawOrStart(
  code: string,
  io: Server,
  options: { allowRestart?: boolean } = {},
): Promise<Room> {
  return withRoomGameplayLock(code, () => initiatePregameDrawOrStartUnlocked(code, io, options));
}

export async function startGameUnlocked(
  code: string,
  io: Server,
  options: { allowRestart?: boolean; customDeck?: Tile[]; startingPlayerId?: string } = {},
): Promise<Room> {
  const room = getRoom(code);
  assertRoomDurabilityOperationAllowed(room, 'match_start');
  assertRoomNotAbandonedOrForfeitBlocked(room);

  if (room.players.length !== 2) {
    throw new Error('Need exactly 2 players to start.');
  }

  // Coalesce concurrent starts into a no-op once the first commit won.
  if (room.state && !options.allowRestart) {
    return room;
  }

  const snapshot = captureRoomLifecycleSnapshot(room);
  try {
    room.preGameDraw = null;
    if (room.preGameDrawTimer) {
      clearTimeout(room.preGameDrawTimer);
      room.preGameDrawTimer = null;
    }

    // Clear any stale async sequences from a previous game so they cannot
    // corrupt the new game's state via dangling Promise closures.
    if (nextHandStartsByRoom.has(code)) {
      if (process.env.NODE_ENV !== 'production') {
        log.info(`[mp-draw-server] startGame: clearing stale nextHandStart for room ${code}`);
      }
      nextHandStartsByRoom.delete(code);
    }

    // Create fresh game state (either first start or restart after stale state)
    room.asyncStateVersion += 1;
    const state0 = createInitialState(room.players, room.config);
    const state1 = startNewHand(state0, options.customDeck ?? randomDeck(state0.config.maxPips), options.startingPlayerId);
    room.state = state1;
    if (options.customDeck) {
      room.activeTileSetSize = options.customDeck.length;
    }
    const expectedTileCount = room.activeTileSetSize;
    assertTileCountInvariant(room.state, `startGame:${code}`, expectedTileCount);
    assertValidGameState(room.state, `startGame:${code}`, expectedTileCount);
    room.ghostMoveLogs = Object.fromEntries(room.players.map((playerId) => [playerId, []]));
    room.ghostTurnIndex = 0;
    if (room.events.some((event) => event.type === 'match_started')) {
      resetRoomEventLog(room);
    }
    appendRoomEvent(room, {
      type: 'match_started',
      payload: {
        players: [...room.players],
        winningScore: room.state.config.winningScore,
      },
    });
    appendRoomEvent(room, {
      type: 'hand_started',
      payload: {
        handNumber: room.state.handNumber,
        currentPlayerId: room.state.playerIds[room.state.currentPlayerIndex],
      },
    });
    room.nextHandReady.clear();
    room.rematchReady.clear();
    room.matchStartReady.clear();
    room.lastHandEndedNotifiedHand = null;
    room.lastHandEndedAtMs = null;
    room.lastBroadcastScores = Object.fromEntries(
      room.state.playerIds.map((pid) => [pid, room.state!.players[pid]?.score ?? 0]),
    );
    await commitLifecycleAfterMutate(room, snapshot);
    notifyGameStateCreated(room, io);
    return room;
  } catch (err) {
    if (!isRoomLifecyclePersistUncertainError(err)) {
      rollbackRoomLifecycleCommit(room, snapshot);
    }
    throw err;
  }
}

/** Locked public start — use `startGameUnlocked` when already holding the gameplay lock. */
export async function startGame(
  code: string,
  io: Server,
  options: { allowRestart?: boolean; customDeck?: Tile[]; startingPlayerId?: string } = {},
): Promise<Room> {
  return withRoomGameplayLock(code, () => startGameUnlocked(code, io, options));
}

export async function nextHand(code: string, io: Server): Promise<Room> {
  const room = getRoom(code);
  assertNewHandAllowed(room);
  assertRoomNotAbandonedOrForfeitBlocked(room);
  if (!room.state) throw new Error('Game not started.');

  if (!room.state.handOver) {
    throw new Error('Hand is not over yet.');
  }

  if (room.state.gameOver) {
    throw new Error('Game is over. Cannot start a new hand.');
  }

  const snapshot = captureRoomLifecycleSnapshot(room);
  try {
    // Start new hand
    room.preGameDraw = null;
    if (room.preGameDrawTimer) {
      clearTimeout(room.preGameDrawTimer);
      room.preGameDrawTimer = null;
    }
    room.asyncStateVersion += 1;
    const state1 = startNewHand(room.state, randomDeck(room.state.config.maxPips));
    room.state = state1;
    assertTileCountInvariant(room.state, `nextHand:${code}`);
    assertValidGameState(room.state, `nextHand:${code}`);
    room.ghostTurnIndex = 0;
    appendRoomEvent(room, {
      type: 'hand_started',
      payload: {
        handNumber: room.state.handNumber,
        currentPlayerId: room.state.playerIds[room.state.currentPlayerIndex],
      },
    });
    room.nextHandReady.clear();
    room.lastHandEndedNotifiedHand = null;
    room.lastHandEndedAtMs = null;
    room.lastBroadcastScores = Object.fromEntries(
      room.state.playerIds.map((pid) => [pid, room.state!.players[pid]?.score ?? 0]),
    );
    await commitLifecycleAfterMutate(room, snapshot);
    return room;
  } catch (err) {
    if (!isRoomLifecyclePersistUncertainError(err)) {
      rollbackRoomLifecycleCommit(room, snapshot);
    }
    throw err;
  }
}

export async function readyForNextHand(
  code: string,
  playerSeatId: string,
  io: Server,
  handNumber?: number,
  onStateReady?: (roomCode: string) => void,
): Promise<{ started: boolean; room: Room; ignored?: boolean; waitMs?: number }> {
  type MarkPhaseResult =
    | { kind: 'return'; value: { started: boolean; room: Room; ignored?: boolean; waitMs?: number } }
    | { kind: 'coalesce'; room: Room; existingStart: Promise<Room>; readyHandNumber: number }
    | {
        kind: 'scheduled';
        room: Room;
        waitMs: number;
        advance: Promise<Room>;
        readyHandNumber: number;
      };

  const markPhase = await withRoomGameplayLock(code, async (): Promise<MarkPhaseResult> => {
    const room = getRoom(code);
    if (room.preGameDraw) {
      return { kind: 'return', value: { started: false, room, ignored: true } };
    }
    if (!room.state) throw new Error('Game not started.');
    if (room.state.gameOver) {
      return { kind: 'return', value: { started: false, room } };
    }
    if (!room.players.includes(playerSeatId)) throw new Error('Player not in room.');
    if (typeof handNumber === 'number' && handNumber !== room.state.handNumber) {
      return { kind: 'return', value: { started: false, room, ignored: true } };
    }
    if (!room.state.handOver) {
      return { kind: 'return', value: { started: false, room } };
    }
    assertNewHandAllowed(room);

    const readyHandNumber = room.state.handNumber;
    const existingStart = nextHandStartsByRoom.get(code);
    if (existingStart) {
      return { kind: 'coalesce', room, existingStart, readyHandNumber };
    }

    const alreadyReady = room.nextHandReady.has(playerSeatId);
    if (alreadyReady) {
      // Duplicate mark while waiting — ignore. Exception: everyone is already
      // ready but no advance is in flight (nextHand rolled back after uncertain
      // flush) — fall through and re-schedule so a client retry can recover.
      if (
        room.nextHandReady.size < room.players.length ||
        nextHandStartsByRoom.has(code)
      ) {
        return { kind: 'return', value: { started: false, room, ignored: true } };
      }
    } else {
      const snapshot = captureRoomLifecycleSnapshot(room);
      room.nextHandReady.add(playerSeatId);
      appendRoomEvent(room, {
        type: 'hand_ready',
        payload: {
          playerSeatId,
          readyCount: room.nextHandReady.size,
          requiredCount: room.players.length,
          handNumber: room.state.handNumber,
        },
      });

      if (room.nextHandReady.size < room.players.length) {
        try {
          await commitReadyMark(room, snapshot);
        } catch (err) {
          if (!isRoomLifecyclePersistUncertainError(err)) {
            rollbackRoomLifecycleCommit(room, snapshot);
          }
          throw err;
        }
        return { kind: 'return', value: { started: false, room } };
      }

      // Both ready: persist the ready marks first so a later nextHand rollback
      // can restore readiness (do not clear nextHandReady before nextHand).
      // (MP_HAND_BOUNDARY_FAST: the marks ride on the new-hand write instead, see commitReadyMark.)
      try {
        await commitReadyMark(room, snapshot);
      } catch (err) {
        if (!isRoomLifecyclePersistUncertainError(err)) {
          rollbackRoomLifecycleCommit(room, snapshot);
        }
        throw err;
      }
    }

    const waitMs = Math.max(
      0,
      MIN_HAND_OVER_MS - (Date.now() - (room.lastHandEndedAtMs ?? Date.now())),
    );

    const advance = (async () => {
      const latest = getRoom(code);
      const endedAt = latest.lastHandEndedAtMs ?? Date.now();
      const delayMs = Math.max(0, MIN_HAND_OVER_MS - (Date.now() - endedAt));
      if (delayMs > 0) {
        await sleep(delayMs);
      }

      return withRoomGameplayLock(code, async () => {
        const fresh = getRoom(code);
        if (
          !fresh.state ||
          fresh.state.gameOver ||
          !fresh.state.handOver ||
          fresh.nextHandReady.size < fresh.players.length
        ) {
          return fresh;
        }

        const startedRoom = await nextHand(code, io);
        onStateReady?.(startedRoom.code);
        return startedRoom;
      });
    })();

    nextHandStartsByRoom.set(code, advance);
    // Swallow rejection on this detached chain — awaiters (scheduled/coalesce)
    // surface RoomLifecyclePersistUncertainError to the socket ack.
    void advance
      .catch(() => undefined)
      .finally(() => {
        if (nextHandStartsByRoom.get(code) === advance) {
          nextHandStartsByRoom.delete(code);
        }
      });

    return { kind: 'scheduled', room, waitMs, advance, readyHandNumber };
  });

  if (markPhase.kind === 'return') {
    return markPhase.value;
  }

  if (markPhase.kind === 'coalesce') {
    const currentRoom = await markPhase.existingStart;
    const currentState = currentRoom.state;
    return {
      started: Boolean(
        currentState &&
          currentState.handNumber !== markPhase.readyHandNumber &&
          !currentState.handOver,
      ),
      room: currentRoom,
      ignored: true,
    };
  }

  const currentRoom = await markPhase.advance;
  const currentState = currentRoom.state;
  return {
    started: Boolean(
      currentState &&
        currentState.handNumber !== markPhase.readyHandNumber &&
        !currentState.handOver,
    ),
    room: currentRoom,
    waitMs: markPhase.waitMs,
  };
}

// Single-sourced from @racehorse/game-core's dtoContracts module — the client
// (client/src/multiplayer/roomTransport.ts's GameActionPayload) imports the
// same type so the two sides of the wire protocol can't silently diverge.
export type ActionPayload = RoomGameActionPayload;

function commitResolvedGameState(room: Room, assertLabel: string, nextState: GameState, autoPassExtras?: string[]) {
  const finalized = finalizeMandatoryAutoPasses(nextState);
  room.state = finalized.state;
  const expectedTileCount = room.activeTileSetSize;
  assertTileCountInvariant(room.state, assertLabel, expectedTileCount);
  assertValidGameState(room.state, assertLabel, expectedTileCount);
  const extras = autoPassExtras?.filter(Boolean) ?? [];
  const merged = [...extras, ...finalized.autoPassedPlayerIds];
  room.pendingAutoPassNotice = merged.length > 0 ? merged : undefined;
}

/**
 * Processes an action for a room.
 * Note: `onStateReady` is passed through to `readyForNextHand` only. `act()` itself does not invoke it.
 */
export async function act(
  code: string,
  playerSeatId: string,
  action: ActionPayload,
  io: Server,
  onStateReady: (roomCode: string) => void,
): Promise<ActResult> {
  return withRoomGameplayLock(code, () =>
    actUnlocked(code, playerSeatId, action, io, onStateReady),
  );
}

/** The room's game position, read inside the gameplay lock right after an action. */
export type ActStateAfter = {
  sequence: number;
  handNumber: number;
  currentSeatId: string | null;
  consecutivePasses: number;
  handOver: boolean;
  gameOver: boolean;
};

/**
 * act(), but the action is decided inside the room's gameplay lock: `decide`
 * sees the room exactly as the action will, and returning null skips the action
 * (the decision it was made for is no longer current). Returns null when
 * skipped, otherwise the act() result plus the position right after it, read
 * before the lock is released. With a `decide` that always returns its action
 * it behaves exactly like act().
 */
export async function actIfCurrent(
  code: string,
  playerSeatId: string,
  io: Server,
  onStateReady: (roomCode: string) => void,
  decide: (room: Room) => ActionPayload | null,
): Promise<{ result: ActResult; action: ActionPayload; after: ActStateAfter } | null> {
  return withRoomGameplayLock(code, async () => {
    // A missing room throws exactly as act() does.
    const action = decide(getRoom(code));
    if (!action) return null;
    const result = await actUnlocked(code, playerSeatId, action, io, onStateReady);
    const state = result.room.state;
    return {
      result,
      action,
      after: {
        sequence: state?.sequence ?? -1,
        handNumber: state?.handNumber ?? -1,
        currentSeatId: state ? state.playerIds[state.currentPlayerIndex] ?? null : null,
        consecutivePasses: state?.consecutivePasses ?? 0,
        handOver: Boolean(state?.handOver),
        gameOver: Boolean(state?.gameOver),
      },
    };
  });
}

async function actUnlocked(
  code: string,
  playerSeatId: string,
  action: ActionPayload,
  io: Server,
  onStateReady: (roomCode: string) => void,
): Promise<ActResult> {
  const room = getRoom(code);
  assertRoomDurabilityOperationAllowed(room, 'gameplay_action');
  assertRoomNotAbandonedOrForfeitBlocked(room);
  if (!room.state) throw new Error('Game not started.');

  const state = room.state;

  if (state.handOver && !state.gameOver && action.type !== 'DRAW' && action.type !== 'PASS') {
    throw new Error('Hand is over. Waiting for next hand to start.');
  }
  if (state.gameOver) {
    throw new Error('Game is over. Only rematch or leave is accepted.');
  }

  const { type } = action;

  // ─────────────────────────────
  // DRAW
  // ─────────────────────────────
  if (type === 'DRAW') {
    drawAudit('action-received', {
      roomCode: code,
      userId: playerSeatId,
      actionType: 'DRAW',
      requestId: (action as { requestId?: string }).requestId,
    });
    if (!canDraw(state, playerSeatId)) {
      const currentId = state.playerIds[state.currentPlayerIndex];
      if (currentId !== playerSeatId) {
        throw new Error("It's not your turn.");
      }
      if (state.boneyard.length <= state.config.deadTileCount) {
        throw new Error('Boneyard locked');
      }
      throw new Error('You have a legal play — you may not draw.');
    }

    const previousState = state;
    const handAtDrawStart = [...(state.players[playerSeatId]?.hand ?? [])];
    const boardAtDraw = state.board;
    const drawHandNumber = state.handNumber;
    const result = resolveDrawUntilPlayableAtomically(state, playerSeatId);
    const drawAutoPassExtras = result.passed ? [playerSeatId] : [];
    commitResolvedGameState(room, `act:DRAW:${code}`, result.state, drawAutoPassExtras);
    appendRoomEvent(room, {
      type: 'draw_requested',
      payload: {
        playerSeatId,
        handNumber: state.handNumber,
      },
    });
    logMpDebug('mp-action', {
      roomCode: room.code,
      playerId: playerSeatId,
      action: 'DRAW',
      event: 'accepted',
      sequence: room.state.sequence,
      handNumber: room.state.handNumber,
      boneyardCount: room.state.boneyard.length,
    });
    for (const step of result.animationSteps) {
      appendRoomEvent(room, {
        type: 'tile_drawn',
        actorSocketId: playerSeatId,
        payload: {
          tile: normalizeTileKey(step.tile),
          boneyardCount: step.boneyardCount,
          drawerHandCount: step.drawerHandCount,
        },
      });
    }
    if (result.passed) {
      appendRoomEvent(room, {
        type: 'turn_passed',
        actorSocketId: playerSeatId,
        payload: {
          handNumber: room.state.handNumber,
        },
      });
    }
    appendGhostDrawSteps(room, playerSeatId, {
      handNumber: drawHandNumber,
      board: boardAtDraw,
      animationSteps: result.animationSteps,
      handAtStart: handAtDrawStart,
      forcedDraw: false,
    });
    appendResolutionEvents(room, previousState, playerSeatId);
    drawAudit('forced-draw-resolved', {
      roomCode: code,
      playerId: playerSeatId,
      drawnCount: result.animationSteps.length,
      stoppedBecause: result.stoppedReason,
      handCount: room.state.players[playerSeatId]?.hand.length ?? 0,
      boneyardCount: room.state.boneyard.length,
    });
    notifyLiveRoomStateCommitted(room);
    return {
      room,
      forcedDrawAnimation: {
        playerId: playerSeatId,
        sequence: room.state.sequence,
        steps: result.animationSteps,
        stoppedReason: result.stoppedReason,
        finalState: room.state,
      },
    };
  }

  // ─────────────────────────────
  // MOVE
  // ─────────────────────────────
  if (type === 'MOVE') {
    drawAudit('action-received', {
      roomCode: code,
      userId: playerSeatId,
      actionType: 'MOVE',
      requestId: (action as { requestId?: string }).requestId,
    });
    if (!action.move) throw new Error('Move payload missing.');

    const { tile } = action.move;
    const position: PlacementPosition = action.move.position ?? action.move.end ?? 'left';

    const move: Move = {
      type: 'play',
      tile: { high: tile.high, low: tile.low },
      position,
    };

    const handBefore = state.players[playerSeatId]?.hand ?? [];
    const scoreDelta = computePlayScore(simulatePlacement(state.board, move.tile, position), state.config);
    const previousState = state;
    const playedTileKey = normalizeTileKey(move.tile);
    const handAfterPlayOnly = handBefore.filter((tile, index) => {
      if (normalizeTileKey(tile) !== playedTileKey) return true;
      return handBefore.findIndex((candidate) => normalizeTileKey(candidate) === playedTileKey) !== index;
    });
    const { state: stateAfterMove, forcedDraw } = applyMove(state, playerSeatId, move);
    appendGhostMove(room, playerSeatId, {
      turn: currentGhostTurn(room),
      hand_number: state.handNumber,
      actor: 'you',
      board_state: serializeGhostBoardState(state.board),
      tile_played: normalizeTileKey(move.tile),
      branch: position,
      hand_before: handBefore.map(normalizeTileKey),
      score_delta: scoreDelta,
      forced_draw: Boolean(forcedDraw),
    });
    room.ghostTurnIndex += 1;
    appendRoomEvent(room, {
      type: 'tile_played',
      actorSocketId: playerSeatId,
      payload: {
        tile: normalizeTileKey(move.tile),
        position,
        scoreDelta,
        forcedDraw: Boolean(forcedDraw),
      },
    });

    let authoritativeState = stateAfterMove;
    let resolvedForced: ResolveForcedDrawResult | null = null;
    if (forcedDraw) {
      resolvedForced = resolveForcedDrawAtomically(state, stateAfterMove, playerSeatId, forcedDraw);
      authoritativeState = resolvedForced.state;
    }

    commitResolvedGameState(
      room,
      forcedDraw ? `act:MOVE:forcedDraw:${code}` : `act:MOVE:${code}`,
      authoritativeState,
    );

    if (forcedDraw && resolvedForced) {
      appendGhostDrawSteps(room, playerSeatId, {
        handNumber: state.handNumber,
        board: stateAfterMove.board,
        animationSteps: resolvedForced.animationSteps,
        handAtStart: handAfterPlayOnly,
        forcedDraw: true,
      });
      drawAudit('forced-draw-resolved', {
        roomCode: code,
        playerId: playerSeatId,
        drawnCount: resolvedForced.animationSteps.length,
        stoppedBecause: resolvedForced.stoppedReason,
        handCount: room.state.players[playerSeatId]?.hand.length ?? 0,
        boneyardCount: room.state.boneyard.length,
      });
      logMpDebug('mp-forced-draw', {
        roomCode: room.code,
        playerId: playerSeatId,
        action: 'MOVE',
        event: 'forced_draw_resolved_sync',
        sequence: room.state.sequence,
        tilesDrawn: resolvedForced.animationSteps.length,
        stoppedReason: resolvedForced.stoppedReason,
        boneyardCount: room.state.boneyard.length,
        handNumber: room.state.handNumber,
      });
      for (const step of resolvedForced.animationSteps) {
        appendRoomEvent(room, {
          type: 'tile_drawn',
          actorSocketId: playerSeatId,
          payload: {
            tile: normalizeTileKey(step.tile),
            boneyardCount: step.boneyardCount,
            drawerHandCount: step.drawerHandCount,
          },
        });
      }
      appendResolutionEvents(room, previousState, playerSeatId);
      notifyLiveRoomStateCommitted(room);
      return {
        room,
        forcedDrawAnimation: {
          playerId: playerSeatId,
          sequence: room.state.sequence,
          steps: resolvedForced.animationSteps,
          stoppedReason: resolvedForced.stoppedReason,
          finalState: room.state as GameState,
        },
      };
    }

    appendResolutionEvents(room, previousState, playerSeatId);
    notifyLiveRoomStateCommitted(room);
    return { room };
  }

  // ─────────────────────────────
  // PASS
  // ─────────────────────────────
  if (type === 'PASS') {
    drawAudit('action-received', {
      roomCode: code,
      userId: playerSeatId,
      actionType: 'PASS',
      requestId: (action as { requestId?: string }).requestId,
    });
    const previousState = state;
    // RK-10: validate the pass BEFORE touching the ghost move log or the turn
    // index. `applyMove` throws for an illegal pass (a legal play existed, or the
    // boneyard is not locked). This used to run *after* `appendGhostMove` +
    // `ghostTurnIndex++`, so a client that raced an illegal PASS (stale legal
    // moves) left a poisoned `branch: 'pass'` entry in room.ghostMoveLogs even
    // though the action was rejected — and that one entry permanently failed the
    // game-over move-log verification, which silently dropped the whole match's
    // `ranked_games` row (the ranked-MP dormancy). Order now matches the MOVE
    // handler: engine first, log only on success.
    const afterPass = applyMove(state, playerSeatId, { type: 'pass' }).state;
    drawAudit('pass-applied', {
      roomCode: code,
      playerId: playerSeatId,
      reason: 'client_pass',
    });
    appendGhostMove(room, playerSeatId, {
      turn: currentGhostTurn(room),
      hand_number: state.handNumber,
      actor: 'you',
      board_state: serializeGhostBoardState(state.board),
      tile_played: null,
      branch: 'pass',
      hand_before: (state.players[playerSeatId]?.hand ?? []).map(normalizeTileKey),
      score_delta: 0,
      forced_draw: false,
    });
    room.ghostTurnIndex += 1;
    commitResolvedGameState(room, `act:PASS:${code}`, afterPass);
    appendRoomEvent(room, {
      type: 'turn_passed',
      actorSocketId: playerSeatId,
      payload: {
        handNumber: state.handNumber,
      },
    });
    appendResolutionEvents(room, previousState, playerSeatId);
    notifyLiveRoomStateCommitted(room);
    return { room };
  }

  throw new Error('Unknown action type.');
}

// Get legal moves for a player
export function getRoomLegalMoves(code: string, playerId: string) {
  const room = getRoom(code);
  if (!room.state) return [];

  const currentId = room.state.playerIds[room.state.currentPlayerIndex];
  if (currentId !== playerId) return [];

  return getLegalMoves(room.state, playerId);
}

// Check if player can draw
export function getRoomCanDraw(code: string, playerId: string): boolean {
  const room = getRoom(code);
  if (!room.state) return false;
  return canDraw(room.state, playerId);
}

// Expose getOpenEnds for client to know valid placements
export function getRoomOpenEnds(code: string) {
  const room = getRoom(code);
  if (!room.state) return [];
  return getOpenEnds(room.state.board);
}

export function getRoomMatchEventMeta(code: string) {
  return getRoomEventMeta(getRoom(code));
}

export function getRoomMatchEventSnapshot(code: string) {
  return getRoomEventSnapshot(getRoom(code));
}
