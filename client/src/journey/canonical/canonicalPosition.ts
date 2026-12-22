import {
  applyMove,
  canonicalizeDailyFritzAuthorityStateV2,
  canDraw,
  collectPhysicalTilesFromBoard,
  collectTileAccountingViolations,
  computePlayScore,
  createInitialState,
  drawOne,
  getLegalMoves,
  isDouble,
  simulatePlacement,
  startNewHand,
  tileKey,
  type BoardState,
  type Config,
  type GameState,
  type PlacementPosition,
  type Tile,
} from '@racehorse/game-core';
import { SnapshotRejected, snapshotUntrusted } from './safeSnapshot.ts';

/**
 * CanonicalPosition v1: a lesson position that is PROVEN reachable in canonical play, not merely well-formed.
 *
 * The certificate is a full 28-tile deck, the starter and the engine-call-level action list of hand 1. The checker
 * rebuilds the position with `createInitialState` + `startNewHand(state, deck, starter)` and replays the actions
 * through game-core (the only rules authority; no second engine), then requires the authored state to equal the
 * replay on every field, with a dedicated check (and a dedicated failure code) per field.
 *
 * SCOPE. v1 is hand 1 of a match that started 0-0. The replay always starts from 0-0, so carried scores and later
 * hands cannot be expressed; opening-hand positions (no tile played yet) are excluded. Points scored INSIDE hand 1
 * by the replayed plays are real and the authored scores must equal them (see `CANONICAL_V1_SCOPE`).
 *
 * The existing 32-bit Daily Fritz digest is never used as equality. The canonical string is compared in full, and
 * it is blind to several fields (`scoringMultiple`, `blockedHandRule`, `endHandBonus`, `maxPips`, `handStarters`,
 * dead-tile order), so those are compared explicitly.
 */

export const CANONICAL_V1_SCOPE = {
  handNumber: 1,
  startingScores: [0, 0],
  openingHandPositionsAllowed: false,
  multiHandCertificates: false,
} as const;

/** The rule fields that define the founder's canonical game. `winningScore` is per match and is not pinned. */
export const CANONICAL_RULE_FIELDS = {
  maxPips: 6,
  tilesPerPlayer: 7,
  deadTileCount: 2,
  scoringMultiple: 5,
  blockedHandRule: 'lowestPips',
  endHandBonus: 'sumOpponentPenalties',
} as const;

/** Required schema identifier. A certificate with any other value is refused, and it is part of the review digest. */
export const CANONICAL_POSITION_SCHEMA = 'racehorse.canonical-position/v1' as const;

export type CertificateAction =
  | { actor: string; kind: 'play'; tile: Tile; position: PlacementPosition }
  /** An explicit `drawOne` call. Forced draws inside `applyMove` are NOT separate actions. */
  | { actor: string; kind: 'draw' }
  | { actor: string; kind: 'pass' };

export interface CanonicalPositionCertificateV1 {
  schema: typeof CANONICAL_POSITION_SCHEMA;
  version: 1;
  positionId: string;
  playerIds: string[];
  config: Config;
  starterId: string;
  /** All 28 tiles in deal order: player 0 hand, player 1 hand, then the boneyard (the last `deadTileCount` are dead). */
  deck: Tile[];
  actions: CertificateAction[];
  /** The player whose view the lesson shows. */
  viewerId: string;
  /** The state the lesson will use. Everything in it is verified against the replay. */
  authored: GameState;
  claimedTurnPhase: TurnPhase;
}

export type TurnPhase = 'turn_start' | 'mid_turn';

export type CertificateFailureCode =
  | 'MALFORMED_CERTIFICATE'
  | 'SCHEMA_UNSUPPORTED'
  | 'POSITION_ID_INVALID'
  | 'UNKNOWN_FIELD'
  | 'TILE_NOT_CANONICAL'
  | 'CONFIG_VALUE_INVALID'
  | 'VIEWER_NOT_TO_MOVE'
  | 'AUTHORED_PUBLIC_HISTORY_REJECTED'
  | 'SCOPE_NOT_HAND_ONE'
  | 'SCOPE_OPENING_HAND'
  | 'SCOPE_TERMINAL_POSITION'
  | 'PLAYER_IDS_MISMATCH'
  | 'CONFIG_MISMATCH'
  | 'CONFIG_NOT_CANONICAL'
  | 'DECK_INVALID'
  | 'HAND_STARTER_MISMATCH'
  | 'ACTION_WRONG_ACTOR'
  | 'ACTION_ILLEGAL'
  | 'DEAD_SUFFIX_MISMATCH'
  | 'TILE_ACCOUNTING'
  | 'DUPLICATE_PHYSICAL_TILE'
  | 'BRANCH_OPEN_END_MISMATCH'
  | 'SCORE_MISMATCH'
  | 'TERMINATION_MISMATCH'
  | 'CURRENT_PLAYER_MISMATCH'
  | 'TURN_PHASE_MISMATCH'
  | 'RACK_MISMATCH'
  | 'MAIN_LINE_MISMATCH'
  | 'BRANCH_MISMATCH'
  | 'BONEYARD_ORDER_MISMATCH'
  | 'SEQUENCE_MISMATCH'
  | 'STATE_STRING_MISMATCH';

export interface CertificateFailure {
  code: CertificateFailureCode;
  detail: string;
}

/** What the VIEWER could have seen, derived from the replay. Never authored. */
export type PublicEvent =
  | { index: number; actor: string; kind: 'play'; tile: Tile; position: PlacementPosition; points: number; wasDouble: boolean }
  /** `tile` is present only for the viewer's own draws. */
  | { index: number; actor: string; kind: 'draw'; count: number; tile?: Tile; forced: boolean }
  | { index: number; actor: string; kind: 'pass' };

export interface CertificateCheckResult {
  ok: boolean;
  failures: CertificateFailure[];
  /** Present when the replay completed (even if comparisons failed). */
  replayed?: GameState;
  turnPhase?: TurnPhase;
  publicHistory?: PublicEvent[];
}

const KNOWN_KEYS = new Set(['schema', 'version', 'positionId', 'playerIds', 'config', 'starterId', 'deck', 'actions', 'viewerId', 'authored', 'claimedTurnPhase']);

/** Deterministic stringify (sorted keys, undefined dropped). */
export function stableStringify(value: unknown): string {
  return stringifyAt(value, 0);
}

/** Beyond this the input cannot be a record this module produced; fail with a typed error instead of overflowing the stack. */
const STRINGIFY_MAX_DEPTH = 200;

function stringifyAt(value: unknown, depth: number): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (depth >= STRINGIFY_MAX_DEPTH) throw new RangeError(`stableStringify: nested deeper than ${STRINGIFY_MAX_DEPTH} levels`);
  if (Array.isArray(value)) return `[${value.map((entry) => stringifyAt(entry, depth + 1)).join(',')}]`;
  const record = value as Record<string, unknown>;
  const entries = Object.keys(record)
    .sort()
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${stringifyAt(record[key], depth + 1)}`);
  return `{${entries.join(',')}}`;
}

const sortedKeys = (tiles: readonly Tile[]): string[] => tiles.map(tileKey).sort();
const orderedKeys = (tiles: readonly Tile[]): string[] => tiles.map(tileKey);
const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((value, index) => value === b[index]);

function fullDeckKeys(maxPips: number): string[] {
  const keys: string[] = [];
  for (let low = 0; low <= maxPips; low += 1) for (let high = low; high <= maxPips; high += 1) keys.push(`${low}|${high}`);
  return keys.sort();
}

/**
 * Walks a branch arm from its hub value tile by tile and returns the outward pip of the last tile.
 * Independent of orientation fields: a chain is valid when each tile shares a half with the previous pip.
 */
function branchOutwardPip(hubValue: number, tiles: readonly { tile: Tile }[]): number | null {
  let current = hubValue;
  for (const { tile } of tiles) {
    if (tile.low === current) current = tile.high;
    else if (tile.high === current) current = tile.low;
    else return null;
  }
  return current;
}

export function branchOpenEndFailures(board: BoardState | null): string[] {
  const problems: string[] = [];
  if (!board) return problems;
  board.hubDoubles.forEach((hub, hubIndex) => {
    hub.branches.forEach((arm, armIndex) => {
      if (!arm || arm.tiles.length === 0) return;
      const outward = branchOutwardPip(hub.hubValue, arm.tiles);
      const last = arm.tiles[arm.tiles.length - 1].tile;
      if (outward === null) problems.push(`hub ${hubIndex} arm ${armIndex}: tiles do not chain from hub value ${hub.hubValue}`);
      else if (outward !== arm.openEnd) problems.push(`hub ${hubIndex} arm ${armIndex}: openEnd ${arm.openEnd} but the last tile ${tileKey(last)} ends on ${outward}`);
      if (arm.openEndIsDouble !== isDouble(last)) problems.push(`hub ${hubIndex} arm ${armIndex}: openEndIsDouble ${arm.openEndIsDouble} but last tile is ${isDouble(last) ? '' : 'not '}a double`);
    });
  });
  return problems;
}

interface ReplayEvent {
  actor: string;
  kind: 'play' | 'draw' | 'pass';
  scored: number;
  wasDouble: boolean;
  tile?: Tile;
  position?: PlacementPosition;
  drewIdentities: Tile[];
  forcedDrawCount: number;
}

/**
 * The turn-phase rule: the position is MID-TURN iff the most recent PLAY was made by the player now to move, it
 * earned the extra turn (it scored or was a double), and no opponent action has happened since. An opponent play,
 * draw or pass after it means that turn already ended. A forced draw by the same player does not end the turn.
 */
export function deriveTurnPhase(
  events: readonly Pick<ReplayEvent, 'actor' | 'kind' | 'scored' | 'wasDouble'>[],
  currentPlayerId: string,
): TurnPhase {
  let lastPlay = -1;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    if (events[i].kind === 'play') {
      lastPlay = i;
      break;
    }
  }
  if (lastPlay < 0) return 'turn_start';
  const play = events[lastPlay];
  if (play.actor !== currentPlayerId) return 'turn_start';
  if (!(play.scored > 0 || play.wasDouble)) return 'turn_start';
  for (let i = lastPlay + 1; i < events.length; i += 1) if (events[i].actor !== currentPlayerId) return 'turn_start';
  return 'mid_turn';
}

function replay(
  cert: CanonicalPositionCertificateV1,
  failures: CertificateFailure[],
): { state: GameState; events: ReplayEvent[] } | null {
  let state: GameState;
  try {
    state = startNewHand(createInitialState(cert.playerIds, cert.config), cert.deck, cert.starterId);
  } catch (error) {
    failures.push({ code: 'DECK_INVALID', detail: `could not start hand 1: ${(error as Error).message}` });
    return null;
  }
  const events: ReplayEvent[] = [];
  for (let index = 0; index < cert.actions.length; index += 1) {
    const action = cert.actions[index];
    const current = state.playerIds[state.currentPlayerIndex];
    if (action.actor !== current) {
      failures.push({ code: 'ACTION_WRONG_ACTOR', detail: `action ${index} is by ${action.actor} but ${current} is to move` });
      return null;
    }
    if (state.handOver || state.gameOver) {
      failures.push({ code: 'ACTION_ILLEGAL', detail: `action ${index} follows the end of the hand` });
      return null;
    }
    try {
      if (action.kind === 'play') {
        const legal = getLegalMoves(state, action.actor).some((m) => m.type === 'play' && tileKey(m.tile) === tileKey(action.tile) && m.position === action.position);
        if (!legal) throw new Error(`${tileKey(action.tile)}@${action.position} is not a legal play`);
        const result = applyMove(state, action.actor, { type: 'play', tile: action.tile, position: action.position });
        const boardPoints = computePlayScore(simulatePlacement(state.board, action.tile, action.position), state.config);
        const before = new Set(state.players[action.actor].hand.map(tileKey));
        const drew = result.state.players[action.actor].hand.filter((t) => !before.has(tileKey(t)));
        events.push({
          actor: action.actor,
          kind: 'play',
          scored: boardPoints,
          wasDouble: isDouble(action.tile),
          tile: action.tile,
          position: action.position,
          drewIdentities: drew,
          forcedDrawCount: drew.length,
        });
        state = result.state;
      } else if (action.kind === 'draw') {
        if (!canDraw(state, action.actor)) throw new Error('an explicit draw is not legal here');
        const result = drawOne(state, action.actor);
        events.push({ actor: action.actor, kind: 'draw', scored: 0, wasDouble: false, drewIdentities: result.drew ? [result.drew] : [], forcedDrawCount: 0 });
        state = result.state;
      } else {
        if (!getLegalMoves(state, action.actor).some((m) => m.type === 'pass')) throw new Error('a pass is not legal here');
        state = applyMove(state, action.actor, { type: 'pass' }).state;
        events.push({ actor: action.actor, kind: 'pass', scored: 0, wasDouble: false, drewIdentities: [], forcedDrawCount: 0 });
      }
    } catch (error) {
      failures.push({ code: 'ACTION_ILLEGAL', detail: `action ${index}: ${(error as Error).message}` });
      return null;
    }
  }
  return { state, events };
}

function toPublicHistory(events: readonly ReplayEvent[], viewerId: string): PublicEvent[] {
  const history: PublicEvent[] = [];
  events.forEach((event, index) => {
    if (event.kind === 'play') {
      history.push({ index, actor: event.actor, kind: 'play', tile: event.tile!, position: event.position!, points: event.scored, wasDouble: event.wasDouble });
      if (event.forcedDrawCount > 0) {
        history.push({ index, actor: event.actor, kind: 'draw', count: event.forcedDrawCount, forced: true, ...(event.actor === viewerId ? { tile: event.drewIdentities[0] } : {}) });
      }
    } else if (event.kind === 'draw') {
      history.push({ index, actor: event.actor, kind: 'draw', count: 1, forced: false, ...(event.actor === viewerId && event.drewIdentities[0] ? { tile: event.drewIdentities[0] } : {}) });
    } else {
      history.push({ index, actor: event.actor, kind: 'pass' });
    }
  });
  return history;
}


const GAME_STATE_KEYS = ['config', 'playerIds', 'players', 'board', 'boneyard', 'deadTiles', 'currentPlayerIndex', 'handNumber', 'handOpen', 'handOver', 'gameOver', 'winnerId', 'consecutivePasses', 'sequence', 'handStarters'];
const CONFIG_KEYS = ['maxPips', 'tilesPerPlayer', 'deadTileCount', 'scoringMultiple', 'blockedHandRule', 'endHandBonus', 'winningScore', 'skipPregameDraw', 'policyProfile'];
const PLAYER_KEYS = ['id', 'hand', 'score'];
const BOARD_KEYS = ['mainLine', 'leftEnd', 'rightEnd', 'leftEndIsDouble', 'rightEndIsDouble', 'hubDoubles'];
const HUB_KEYS = ['hubId', 'laneType', 'laneRef', 'branchDepth', 'tileIndex', 'mainlineIndex', 'hubValue', 'leftSideFilled', 'rightSideFilled', 'isCrossed', 'branches'];
const ARM_KEYS = ['tiles', 'openEnd', 'openEndIsDouble'];
const PLACED_KEYS = ['tile', 'orientation'];
const TILE_KEYS = ['low', 'high'];
const ACTION_KEYS = ['actor', 'kind', 'tile', 'position'];

export const POSITION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Structural validation that runs before anything is compared: unsupported fields, tile shape, config values, ids. */
function structuralFailures(cert: CanonicalPositionCertificateV1): CertificateFailure[] {
  const out: CertificateFailure[] = [];
  const add = (code: CertificateFailureCode, detail: string) => out.push({ code, detail });
  const extra = (value: unknown, allowed: readonly string[], path: string) => {
    if (!isRecord(value)) {
      add('MALFORMED_CERTIFICATE', `${path} is not an object`);
      return false;
    }
    for (const key of Object.keys(value)) if (!allowed.includes(key)) add('UNKNOWN_FIELD', `${path}.${key} is not a supported field`);
    return true;
  };
  const tile = (value: unknown, path: string) => {
    if (!extra(value, TILE_KEYS, path)) return;
    const { low, high } = value as { low: unknown; high: unknown };
    if (!Number.isInteger(low) || !Number.isInteger(high) || (low as number) < 0 || (high as number) > CANONICAL_RULE_FIELDS.maxPips || (low as number) > (high as number)) {
      add('TILE_NOT_CANONICAL', `${path} is ${JSON.stringify(value)}; a tile is { low, high } with integers 0 <= low <= high <= ${CANONICAL_RULE_FIELDS.maxPips}`);
    }
  };

  if (cert.schema !== CANONICAL_POSITION_SCHEMA) add('SCHEMA_UNSUPPORTED', `schema is ${JSON.stringify(cert.schema)}; expected ${CANONICAL_POSITION_SCHEMA}`);
  if (typeof cert.positionId !== 'string' || !POSITION_ID_PATTERN.test(cert.positionId)) add('POSITION_ID_INVALID', `positionId ${JSON.stringify(cert.positionId)} must match ${POSITION_ID_PATTERN}`);
  if (cert.claimedTurnPhase !== 'turn_start' && cert.claimedTurnPhase !== 'mid_turn') add('MALFORMED_CERTIFICATE', 'claimedTurnPhase must be "turn_start" or "mid_turn"');
  if (typeof cert.viewerId !== 'string' || typeof cert.starterId !== 'string' || !cert.playerIds.every((id) => typeof id === 'string')) add('MALFORMED_CERTIFICATE', 'player and starter ids must be strings');

  // configuration: supported keys, finite values, the canonical policy
  if (extra(cert.config, CONFIG_KEYS, 'config')) {
    const c = cert.config as unknown as Record<string, unknown>;
    for (const field of ['maxPips', 'tilesPerPlayer', 'deadTileCount', 'scoringMultiple', 'winningScore']) {
      if (typeof c[field] !== 'number' || !Number.isFinite(c[field] as number) || !Number.isInteger(c[field])) add('CONFIG_VALUE_INVALID', `config.${field} must be a finite integer, got ${String(c[field])}`);
    }
    if (typeof c.winningScore === 'number' && Number.isFinite(c.winningScore) && c.winningScore <= 0) add('CONFIG_VALUE_INVALID', 'config.winningScore must be positive');
    if (c.skipPregameDraw !== undefined && typeof c.skipPregameDraw !== 'boolean') add('CONFIG_VALUE_INVALID', 'config.skipPregameDraw must be a boolean when present');
    if (c.policyProfile !== undefined && c.policyProfile !== null) add('CONFIG_NOT_CANONICAL', `config.policyProfile must be absent for the canonical game, got ${JSON.stringify(c.policyProfile)}`);
  }

  // deck and actions
  cert.deck.forEach((entry, index) => tile(entry, `deck[${index}]`));
  cert.actions.forEach((action, index) => {
    if (!extra(action, ACTION_KEYS, `actions[${index}]`)) return;
    if (action.kind !== 'play' && action.kind !== 'draw' && action.kind !== 'pass') add('MALFORMED_CERTIFICATE', `actions[${index}].kind is ${JSON.stringify((action as { kind?: unknown }).kind)}`);
    if (typeof action.actor !== 'string') add('MALFORMED_CERTIFICATE', `actions[${index}].actor must be a string`);
    if (action.kind === 'play') {
      tile((action as { tile?: unknown }).tile, `actions[${index}].tile`);
      if (typeof (action as { position?: unknown }).position !== 'string') add('MALFORMED_CERTIFICATE', `actions[${index}].position must be a string`);
    } else if ('tile' in action || 'position' in action) {
      add('UNKNOWN_FIELD', `actions[${index}] is a ${String((action as { kind?: unknown }).kind)} and must not carry a tile or position`);
    }
  });

  // the authored state
  const authored = cert.authored as unknown;
  if (extra(authored, GAME_STATE_KEYS, 'authored')) {
    const a = authored as Record<string, unknown>;
    extra(a.config, CONFIG_KEYS, 'authored.config');
    const players = a.players;
    if (extra(players, cert.playerIds, 'authored.players')) {
      for (const id of cert.playerIds) {
        const player = (players as Record<string, unknown>)[id];
        if (extra(player, PLAYER_KEYS, `authored.players.${id}`) && Array.isArray((player as { hand: unknown }).hand)) {
          ((player as { hand: unknown[] }).hand).forEach((entry, index) => tile(entry, `authored.players.${id}.hand[${index}]`));
        } else if (isRecord(player)) add('MALFORMED_CERTIFICATE', `authored.players.${id}.hand must be an array`);
      }
    }
    for (const field of ['boneyard', 'deadTiles'] as const) {
      if (!Array.isArray(a[field])) add('MALFORMED_CERTIFICATE', `authored.${field} must be an array`);
      else (a[field] as unknown[]).forEach((entry, index) => tile(entry, `authored.${field}[${index}]`));
    }
    const board = a.board;
    if (board !== null && extra(board, BOARD_KEYS, 'authored.board')) {
      const b = board as Record<string, unknown>;
      if (!Array.isArray(b.mainLine) || !Array.isArray(b.hubDoubles)) add('MALFORMED_CERTIFICATE', 'authored.board.mainLine and hubDoubles must be arrays');
      else {
        (b.mainLine as unknown[]).forEach((placed, index) => {
          if (extra(placed, PLACED_KEYS, `authored.board.mainLine[${index}]`)) tile((placed as { tile: unknown }).tile, `authored.board.mainLine[${index}].tile`);
        });
        (b.hubDoubles as unknown[]).forEach((hub, h) => {
          if (!extra(hub, HUB_KEYS, `authored.board.hubDoubles[${h}]`)) return;
          const branches = (hub as { branches: unknown }).branches;
          if (!Array.isArray(branches)) return add('MALFORMED_CERTIFICATE', `authored.board.hubDoubles[${h}].branches must be an array`);
          branches.forEach((arm, k) => {
            if (arm === null) return;
            if (!extra(arm, ARM_KEYS, `authored.board.hubDoubles[${h}].branches[${k}]`)) return;
            const tiles = (arm as { tiles: unknown }).tiles;
            if (!Array.isArray(tiles)) return add('MALFORMED_CERTIFICATE', `authored.board.hubDoubles[${h}].branches[${k}].tiles must be an array`);
            tiles.forEach((placed, index) => {
              if (extra(placed, PLACED_KEYS, `branch tile [${h}][${k}][${index}]`)) tile((placed as { tile: unknown }).tile, `branch tile [${h}][${k}][${index}].tile`);
            });
          });
        });
      }
    }
  }
  return out;
}

/**
 * AUTHORING/INTERNAL DIAGNOSTIC. The `detail` strings of its failures are written for the person authoring a certificate
 * and DO echo certificate content, including hidden tiles (for example the replayed opponent rack). Player-facing code must
 * never import this module or show these details; the review gate reduces them to failure codes. No production module
 * imports it today. That is a convention checked by a test (a tripwire), not a language-level boundary.
 */
export function checkCanonicalPositionCertificate(cert: CanonicalPositionCertificateV1): CertificateCheckResult {
  let own: CanonicalPositionCertificateV1;
  try {
    // One bounded, getter-safe copy; the checker below never reads the caller's object again.
    own = structuredClone(snapshotUntrusted<CanonicalPositionCertificateV1>(cert));
  } catch (error) {
    if (error instanceof SnapshotRejected) return { ok: false, failures: [{ code: 'MALFORMED_CERTIFICATE', detail: `the certificate is not safe, bounded plain data: ${error.reason}` }] };
    throw error;
  }
  try {
    return checkCertificate(own);
  } catch (error) {
    // a structurally broken certificate is a rejection, never an exception the caller could mistake for success
    return { ok: false, failures: [{ code: 'MALFORMED_CERTIFICATE', detail: `checker could not read the certificate: ${(error as Error).message}` }] };
  }
}

function checkCertificate(cert: CanonicalPositionCertificateV1): CertificateCheckResult {
  const failures: CertificateFailure[] = [];
  const fail = (code: CertificateFailureCode, detail: string) => failures.push({ code, detail });
  const unknown = cert && typeof cert === 'object' ? Object.keys(cert).filter((key) => !KNOWN_KEYS.has(key)) : [];
  if (!cert || cert.version !== 1 || !Array.isArray(cert.deck) || !Array.isArray(cert.actions) || !cert.authored || !Array.isArray(cert.playerIds)) {
    return { ok: false, failures: [{ code: 'MALFORMED_CERTIFICATE', detail: 'not a CanonicalPositionCertificateV1' }] };
  }
  for (const key of unknown) {
    fail(key.toLowerCase().includes('history') ? 'AUTHORED_PUBLIC_HISTORY_REJECTED' : 'MALFORMED_CERTIFICATE', `unexpected field "${key}": public history is derived from the replay, never authored`);
  }
  const structural = structuralFailures(cert);
  if (structural.length > 0) return { ok: false, failures: [...failures, ...structural] };
  const authored = cert.authored;

  // scope
  if (authored.handNumber !== CANONICAL_V1_SCOPE.handNumber) fail('SCOPE_NOT_HAND_ONE', `handNumber is ${authored.handNumber}`);
  if (!authored.handOpen || !authored.board || cert.actions.length === 0) fail('SCOPE_OPENING_HAND', 'opening-hand positions are out of scope for v1');
  if (authored.handOver || authored.gameOver || authored.winnerId !== null) fail('SCOPE_TERMINAL_POSITION', 'a finished hand or game is not a lesson position');

  // identity of the players and the configuration
  if (cert.playerIds.length !== 2) fail('PLAYER_IDS_MISMATCH', `v1 is two-player; got ${cert.playerIds.length} players`);
  if (!sameList(cert.playerIds, authored.playerIds) || !cert.playerIds.includes(cert.viewerId)) {
    fail('PLAYER_IDS_MISMATCH', `certificate players ${JSON.stringify(cert.playerIds)}, authored ${JSON.stringify(authored.playerIds)}, viewer ${cert.viewerId}`);
    return { ok: false, failures }; // per-player comparisons are meaningless without matching ids
  }
  if (stableStringify(cert.config) !== stableStringify(authored.config)) {
    fail('CONFIG_MISMATCH', `authored config ${stableStringify(authored.config)} differs from the certified config ${stableStringify(cert.config)}`);
  }
  for (const [field, expected] of Object.entries(CANONICAL_RULE_FIELDS)) {
    const actual = (cert.config as unknown as Record<string, unknown>)[field];
    if (actual !== expected) fail('CONFIG_NOT_CANONICAL', `${field} is ${String(actual)}; canonical is ${expected}`);
  }

  // deck
  const deckProblem = (() => {
    if (cert.deck.length !== 28) return `deck has ${cert.deck.length} tiles`;
    if (!sameList(sortedKeys(cert.deck), fullDeckKeys(cert.config.maxPips))) return 'deck is not the 28 distinct tiles of the double-six set';
    return null;
  })();
  if (deckProblem) fail('DECK_INVALID', deckProblem);

  // starter
  if (!cert.playerIds.includes(cert.starterId) || !sameList(authored.handStarters ?? [], [cert.starterId])) {
    fail('HAND_STARTER_MISMATCH', `starter ${cert.starterId}; authored handStarters ${JSON.stringify(authored.handStarters)}`);
  }

  // structural checks on the AUTHORED state, independent of the replay
  const k = cert.config.deadTileCount;
  const tail = authored.boneyard.slice(Math.max(0, authored.boneyard.length - k));
  if (authored.deadTiles.length !== k || !sameList(orderedKeys(authored.deadTiles), orderedKeys(tail))) {
    fail('DEAD_SUFFIX_MISMATCH', `deadTiles ${JSON.stringify(orderedKeys(authored.deadTiles))} is not the last ${k} of the boneyard ${JSON.stringify(orderedKeys(tail))}`);
  }
  const physical = [
    ...authored.playerIds.flatMap((id) => authored.players[id]?.hand ?? []),
    ...authored.boneyard,
    ...collectPhysicalTilesFromBoard(authored.board),
  ];
  const seen = new Map<string, number>();
  for (const tile of physical) seen.set(tileKey(tile), (seen.get(tileKey(tile)) ?? 0) + 1);
  const duplicates = [...seen].filter(([, count]) => count > 1).map(([key]) => key);
  if (duplicates.length > 0) fail('DUPLICATE_PHYSICAL_TILE', `counted more than once across racks, boneyard, main line and branches: ${duplicates.join(', ')}`);
  else {
    const accounting = collectTileAccountingViolations(authored);
    if (accounting.length > 0) fail('TILE_ACCOUNTING', accounting.join('; '));
    else if (physical.length !== 28) fail('TILE_ACCOUNTING', `${physical.length} physical tiles instead of 28`);
  }
  for (const problem of branchOpenEndFailures(authored.board)) fail('BRANCH_OPEN_END_MISMATCH', problem);

  // replay
  if (deckProblem || !cert.playerIds.includes(cert.starterId)) return { ok: false, failures };
  const replayResult = replay(cert, failures);
  if (!replayResult) return { ok: false, failures };
  const { state: replayed, events } = replayResult;

  // field-by-field comparison with the replay
  const currentId = replayed.playerIds[replayed.currentPlayerIndex];
  for (const id of replayed.playerIds) {
    const a = authored.players[id];
    const r = replayed.players[id];
    if (!a || a.score !== r.score) fail('SCORE_MISMATCH', `${id}: authored score ${a?.score}, replayed ${r.score}`);
    if (!a || !sameList(sortedKeys(a.hand), sortedKeys(r.hand))) fail('RACK_MISMATCH', `${id}: authored rack ${JSON.stringify(a ? sortedKeys(a.hand) : null)}, replayed ${JSON.stringify(sortedKeys(r.hand))}`);
  }
  if (authored.handOver !== replayed.handOver || authored.gameOver !== replayed.gameOver || authored.winnerId !== replayed.winnerId || authored.consecutivePasses !== replayed.consecutivePasses) {
    fail('TERMINATION_MISMATCH', `authored handOver=${authored.handOver} gameOver=${authored.gameOver} winner=${authored.winnerId} passes=${authored.consecutivePasses}; replayed handOver=${replayed.handOver} gameOver=${replayed.gameOver} winner=${replayed.winnerId} passes=${replayed.consecutivePasses}`);
  }
  if (replayed.handOver || replayed.gameOver) fail('SCOPE_TERMINAL_POSITION', 'the replay ends the hand');
  if (authored.currentPlayerIndex !== replayed.currentPlayerIndex) fail('CURRENT_PLAYER_MISMATCH', `authored index ${authored.currentPlayerIndex}, replayed ${replayed.currentPlayerIndex}`);
  if (cert.viewerId !== currentId) fail('VIEWER_NOT_TO_MOVE', `the viewer is ${cert.viewerId} but ${currentId} is to move; a lesson position shows the view of the player to move`);
  const turnPhase = deriveTurnPhase(events, currentId);
  if (cert.claimedTurnPhase !== turnPhase) fail('TURN_PHASE_MISMATCH', `claimed ${cert.claimedTurnPhase}, derived ${turnPhase}`);

  const mainOf = (b: BoardState | null) => stableStringify(b ? { main: b.mainLine, left: b.leftEnd, right: b.rightEnd, ld: b.leftEndIsDouble, rd: b.rightEndIsDouble } : null);
  const branchOf = (b: BoardState | null) => stableStringify(b ? b.hubDoubles : null);
  if (mainOf(authored.board) !== mainOf(replayed.board)) fail('MAIN_LINE_MISMATCH', 'authored main line / ends differ from the replay');
  if (branchOf(authored.board) !== branchOf(replayed.board)) fail('BRANCH_MISMATCH', 'authored hubs / branch arms differ from the replay');
  if (!sameList(orderedKeys(authored.boneyard), orderedKeys(replayed.boneyard))) fail('BONEYARD_ORDER_MISMATCH', 'authored boneyard order differs from the replay');
  if (authored.sequence !== replayed.sequence || authored.handNumber !== replayed.handNumber) fail('SEQUENCE_MISMATCH', `authored sequence ${authored.sequence}, replayed ${replayed.sequence}`);
  if (canonicalizeDailyFritzAuthorityStateV2(authored) !== canonicalizeDailyFritzAuthorityStateV2(replayed)) {
    fail('STATE_STRING_MISMATCH', 'the full canonical state strings differ');
  }

  return { ok: failures.length === 0, failures, replayed, turnPhase, publicHistory: toPublicHistory(events, cert.viewerId) };
}

export function certificateFailureCodes(result: CertificateCheckResult): CertificateFailureCode[] {
  return result.failures.map((f) => f.code);
}
