import {
  applyMove,
  computeOpenEndsSum,
  computePlayScore,
  getLegalMoves,
  getOpenEnds,
  isDouble,
  simulatePlacement,
  tileKey,
  collectPhysicalTilesFromBoard,
  type BoardState,
  type GameState,
  type PlacementPosition,
  type Tile,
} from '@racehorse/game-core';

/**
 * Exact-fact evaluator (Phase 2.1 claim grammar C1-C15).
 *
 * RULES AUTHORITY: game-core only (`getLegalMoves`, `applyMove`, `simulatePlacement`, `computePlayScore`). There is no
 * second rules engine and no rollout, heuristic or bot policy anywhere in this file.
 *
 * WHAT IS EXACT. The search plays out only the VIEWER's own plays. It never reads anything the viewer cannot see:
 *  - a forced draw (`applyMove` returned a `forcedDraw`) ends a branch as a `forced_draw` leaf and the state that
 *    follows is never inspected (it holds a hidden tile). Points collected before it are a LOWER bound only.
 *  - the hidden-information invariance test (`exactFactEvaluator.test.ts`) reassigns the opponent rack, the drawable
 *    pile and the dead tiles and requires identical output.
 *
 * WHAT IS NOT CLAIMED. Nothing here says a move is best, better, safe or risky, and nothing predicts the opponent or
 * a blocked hand. The go-out bonus depends on the opponent's hidden pips, so `points` are PLAY points only.
 */

export type PlayAction = { tile: Tile; position: PlacementPosition };

export interface PlayStep extends PlayAction {
  /** Points this play scores (open-end total divided by five when it is a non-zero multiple of five). */
  points: number;
  /** Sum of the open ends after the play. */
  openEndTotal: number;
  /** The play scored or was a double: the same player acts again. */
  earnsExtraTurn: boolean;
}

export type LeafKind =
  /** The turn ends with no hidden information involved (the next action belongs to the opponent, or a forced pass). */
  | 'turn_end'
  /** The last tile went out. The bonus is NOT included in `points`. */
  | 'out'
  /** After this play there was no legal follow-up and the drawable pile was not empty: a forced draw of an unseen tile. */
  | 'forced_draw'
  /** The node budget ran out. Nothing below this point is known. */
  | 'truncated';

export interface Leaf {
  kind: LeafKind;
  plays: PlayStep[];
  /** Sum of the plays' points. A lower bound when anything further could follow (forced_draw, truncated). */
  points: number;
  /** The viewer's rack after these plays. Meaningful for `turn_end` and `out` only. */
  rackAfter: Tile[];
  /** Open-end values after these plays. Meaningful for `turn_end` and `out` only. */
  openEndsAfter: number[];
}

export interface MoveEvaluation {
  action: PlayAction;
  key: string;
  /** C2 */
  firstPlay: PlayStep;
  /** Every way the turn can continue from this first play, using only the viewer's own plays. */
  leaves: Leaf[];
  /** True when the whole subtree was searched. */
  exhaustive: boolean;
  hasForcedDrawLeaf: boolean;
  /**
   * C7: the leaf with the most play points among leaves that contain at least one actual play (a witness: the points are
   * certain, more may exist when a forced draw follows). Null when no such leaf exists, so no empty sequence can ever be
   * presented as evidence.
   */
  bestWitness: Leaf | null;
  /** A player-readable name for where the first play goes ("left end", "first branch off the 6-6 double"). */
  endName: string;
  /** The first play itself ends the hand (it is the last tile and goes out). */
  firstPlayEndsHand: boolean;
  /** C10: a leaf where the viewer goes out, or null. */
  goOutWitness: Leaf | null;
  /** C8: an exact ceiling on this-turn play points, or null when it cannot be stated (forced draw or truncation). */
  exactMaxPoints: number | null;
  /** C11: true = provably no sequence goes out; false = one does; null = cannot be stated. */
  provablyCannotGoOut: boolean | null;
}

export interface UnseenFacts {
  /** (a) unseen identities, sorted keys. */
  unseen: string[];
  /** (b) the unseen identities that fit some open end of the board. NOT the same as playable. */
  fitting: string[];
  opponentTileCount: number;
  drawablePileCount: number;
  lockedTileCount: number;
  /** (c) bounds on how many of `fitting` are physically live (not locked). */
  liveBounds: { min: number; max: number };
  /** (d) bounds on how many of `fitting` the opponent holds. */
  opponentHoldsBounds: { min: number; max: number };
  /** The most one tile you cannot see could score in a single play on this board. Includes locked tiles, so it is a ceiling. */
  maxSingleScore: number;
}

export interface TurnEvaluation {
  viewerId: string;
  exhaustive: boolean;
  moves: MoveEvaluation[];
  /** Unseen facts on the board as it stands now (before any play). */
  unseenNow: UnseenFacts;
  /** Unseen facts after each first play alone, keyed by `MoveEvaluation.key`. */
  unseenAfterFirstPlay: Record<string, UnseenFacts>;
}

export const DEFAULT_NODE_BUDGET = 400_000;

/** Bumped whenever claim wording or the conditions under which a claim is emitted change. Bound into review digests. */
export const EVALUATOR_GRAMMAR_VERSION = 'claims/2' as const;

const label = (tile: Tile): string => {
  const low = Math.min(tile.low, tile.high);
  const high = Math.max(tile.low, tile.high);
  return `${low}-${high}`;
};
export const actionKey = (action: PlayAction): string => `${label(action.tile)}@${action.position}`;

const ALL_TILES: Tile[] = (() => {
  const tiles: Tile[] = [];
  for (let low = 0; low <= 6; low += 1) for (let high = low; high <= 6; high += 1) tiles.push({ low, high });
  return tiles;
})();

const openEndValues = (board: BoardState | null): number[] => (board ? getOpenEnds(board).map((end) => end.matchValue).sort((a, b) => a - b) : []);

function stepFor(state: GameState, action: PlayAction): PlayStep {
  const board = simulatePlacement(state.board, action.tile, action.position);
  const points = computePlayScore(board, state.config);
  return { tile: action.tile, position: action.position, points, openEndTotal: computeOpenEndsSum(board), earnsExtraTurn: points > 0 || isDouble(action.tile) };
}

const ORDINALS = ['first', 'second', 'third', 'fourth'];

/** Player-readable name of a placement position. Never exposes the internal `branch-h-a` form. */
export function describeEnd(board: BoardState | null, position: PlacementPosition): string {
  if (position === 'left') return 'left end';
  if (position === 'right') return 'right end';
  const match = /^branch-(\d+)-(\d+)$/.exec(position);
  const hub = match && board ? board.hubDoubles[Number(match[1])] : undefined;
  if (!match || !hub) return 'branch end';
  return `${ORDINALS[Number(match[2])] ?? 'next'} branch off the ${hub.hubValue}-${hub.hubValue} double`;
}

const ownPlays = (state: GameState, viewerId: string): PlayAction[] =>
  getLegalMoves(state, viewerId)
    .filter((move) => move.type === 'play')
    .map((move) => ({ tile: (move as { tile: Tile }).tile, position: (move as { position: PlacementPosition }).position }));

/** C1: the legal first plays, as the engine lists them. */
export function legalFirstPlays(state: GameState, viewerId: string): PlayAction[] {
  if (state.playerIds[state.currentPlayerIndex] !== viewerId) throw new Error(`${viewerId} is not the player to move`);
  return ownPlays(state, viewerId);
}

function searchFrom(state: GameState, viewerId: string, first: PlayAction, budget: { left: number }): { leaves: Leaf[]; exhaustive: boolean } {
  const leaves: Leaf[] = [];
  let exhaustive = true;

  const walk = (current: GameState, action: PlayAction, plays: PlayStep[]): void => {
    if (budget.left <= 0) {
      exhaustive = false;
      leaves.push({ kind: 'truncated', plays, points: plays.reduce((s, p) => s + p.points, 0), rackAfter: [], openEndsAfter: [] });
      return;
    }
    budget.left -= 1;
    const step = stepFor(current, action);
    const nextPlays = [...plays, step];
    const points = nextPlays.reduce((s, p) => s + p.points, 0);
    const result = applyMove(current, viewerId, { type: 'play', tile: action.tile, position: action.position });
    // A forced draw puts an UNSEEN tile in the viewer's hand. Stop here and never look at what follows.
    if (result.forcedDraw !== null) {
      leaves.push({ kind: 'forced_draw', plays: nextPlays, points, rackAfter: [], openEndsAfter: [] });
      return;
    }
    const next = result.state;
    const rackAfter = next.players[viewerId].hand.map((t) => ({ ...t }));
    const openEndsAfter = openEndValues(next.board);
    if (next.handOver) {
      leaves.push({ kind: rackAfter.length === 0 ? 'out' : 'turn_end', plays: nextPlays, points, rackAfter, openEndsAfter });
      return;
    }
    if (next.playerIds[next.currentPlayerIndex] !== viewerId) {
      leaves.push({ kind: 'turn_end', plays: nextPlays, points, rackAfter, openEndsAfter });
      return;
    }
    const follow = ownPlays(next, viewerId);
    if (follow.length === 0) {
      // extra turn earned but nothing can be played and nothing can be drawn: the turn ends by a forced pass
      leaves.push({ kind: 'turn_end', plays: nextPlays, points, rackAfter, openEndsAfter });
      return;
    }
    for (const move of follow) walk(next, move, nextPlays);
  };

  walk(state, first, []);
  return { leaves, exhaustive };
}

const fitsAnyOpenEnd = (probe: GameState, opponentId: string): boolean => getLegalMoves(probe, opponentId).some((move) => move.type === 'play');

/**
 * C14 / C15 and the unseen-tile model. `fitting` is derived by asking the engine whether a lone tile could be played
 * on this board, so it follows the engine's own legality, not a restatement of it. A fitting tile is NOT claimed to be
 * live: the two locked tiles are among the unseen identities and may be fitting.
 */
export function unseenFacts(state: GameState, viewerId: string, board: BoardState | null, rack: readonly Tile[]): UnseenFacts {
  const opponentId = state.playerIds.find((id) => id !== viewerId)!;
  const known = new Set([...collectPhysicalTilesFromBoard(board), ...rack].map(tileKey));
  const unseenTiles = ALL_TILES.filter((tile) => !known.has(tileKey(tile)));
  const opponentTileCount = state.players[opponentId].hand.length;
  const lockedTileCount = state.config.deadTileCount;
  const drawablePileCount = Math.max(0, state.boneyard.length - lockedTileCount);
  if (unseenTiles.length !== opponentTileCount + drawablePileCount + lockedTileCount) {
    throw new Error(`unseen accounting: ${unseenTiles.length} identities but opponent ${opponentTileCount} + pile ${drawablePileCount} + locked ${lockedTileCount}`);
  }
  const opponentIndex = state.playerIds.indexOf(opponentId);
  const fitting: Tile[] = [];
  let maxSingleScore = 0;
  for (const tile of unseenTiles) {
    const probe: GameState = {
      ...state,
      board,
      handOpen: true,
      handOver: false,
      currentPlayerIndex: opponentIndex,
      players: { ...state.players, [opponentId]: { ...state.players[opponentId], hand: [{ ...tile }] } },
    };
    if (!fitsAnyOpenEnd(probe, opponentId)) continue;
    fitting.push(tile);
    for (const move of getLegalMoves(probe, opponentId)) {
      if (move.type !== 'play') continue;
      maxSingleScore = Math.max(maxSingleScore, computePlayScore(simulatePlacement(board, tile, move.position), state.config));
    }
  }
  const c = fitting.length;
  return {
    unseen: unseenTiles.map(label).sort(),
    fitting: fitting.map(label).sort(),
    opponentTileCount,
    drawablePileCount,
    lockedTileCount,
    liveBounds: { min: Math.max(0, c - lockedTileCount), max: c },
    opponentHoldsBounds: { min: Math.max(0, c - (drawablePileCount + lockedTileCount)), max: Math.min(c, opponentTileCount) },
    maxSingleScore,
  };
}

export function evaluateOwnTurn(state: GameState, viewerId: string, options: { maxNodes?: number } = {}): TurnEvaluation {
  const firsts = legalFirstPlays(state, viewerId);
  const budget = { left: options.maxNodes ?? DEFAULT_NODE_BUDGET };
  const rack = state.players[viewerId].hand;
  const moves: MoveEvaluation[] = [];
  const unseenAfterFirstPlay: Record<string, UnseenFacts> = {};
  let allExhaustive = true;
  for (const action of firsts) {
    const { leaves, exhaustive } = searchFrom(state, viewerId, action, budget);
    allExhaustive = allExhaustive && exhaustive;
    const hasForcedDrawLeaf = leaves.some((leaf) => leaf.kind === 'forced_draw');
    const witnessable = leaves.filter((leaf) => leaf.plays.length >= 1);
    const bestWitness = witnessable.length === 0 ? null : witnessable.reduce((best, leaf) => (leaf.points > best.points ? leaf : best), witnessable[0]);
    const goOutWitness = leaves.find((leaf) => leaf.kind === 'out') ?? null;
    const exact = exhaustive && !hasForcedDrawLeaf;
    const key = actionKey(action);
    moves.push({
      action,
      key,
      firstPlay: stepFor(state, action),
      leaves,
      exhaustive,
      hasForcedDrawLeaf,
      bestWitness,
      endName: describeEnd(state.board, action.position),
      firstPlayEndsHand: leaves.some((leaf) => leaf.kind === 'out' && leaf.plays.length === 1),
      goOutWitness,
      exactMaxPoints: exact && bestWitness ? bestWitness.points : null,
      provablyCannotGoOut: goOutWitness ? false : exact ? true : null,
    });
    const boardAfter = simulatePlacement(state.board, action.tile, action.position);
    const rackAfter = rack.filter((t) => tileKey(t) !== tileKey(action.tile));
    unseenAfterFirstPlay[key] = unseenFacts(state, viewerId, boardAfter, rackAfter);
  }
  return { viewerId, exhaustive: allExhaustive, moves, unseenNow: unseenFacts(state, viewerId, state.board, rack), unseenAfterFirstPlay };
}

// ─── The approved claim grammar ─────────────────────────────

export const APPROVED_CLAIM_IDS = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10', 'C11', 'C12', 'C13', 'C14', 'C15'] as const;
export type ClaimId = (typeof APPROVED_CLAIM_IDS)[number];

export interface Claim {
  id: ClaimId;
  /** The move the claim is about (`MoveEvaluation.key`), or `a|b` for a comparison. */
  subject: string;
  text: string;
  /** Always true for a claim this module emits: a claim that cannot be exact is not emitted. */
  exact: true;
  /** C10 and C7 never include the go-out bonus. */
  excludesGoOutBonus: boolean;
}

const sequenceText = (plays: PlayStep[]): string => plays.map((p) => `${label(p.tile)} (${p.points})`).join(', then ');
const pts = (n: number): string => `${n} point${n === 1 ? '' : 's'}`;
const playPts = (n: number): string => `${n} play point${n === 1 ? '' : 's'}`;

/**
 * Turns an evaluation into the claims it can PROVE. A claim that would need a forced-draw result, a truncated
 * search, the go-out bonus, a hidden tile or a judgement of quality is not produced at all.
 *
 * "Play points" means points from open-end totals. The go-out bonus depends on the opponent's hidden pips, so it is never
 * included, never estimated and never presented as zero: every points claim says so, and a comparison (C9) is withheld
 * when the move it caps could go out.
 */
export function buildClaims(evaluation: TurnEvaluation): Claim[] {
  const claims: Claim[] = [];
  const add = (id: ClaimId, subject: string, text: string) => claims.push({ id, subject, text, exact: true, excludesGoOutBonus: true });
  const NO_BONUS = 'not counting any go-out bonus';

  for (const move of evaluation.moves) {
    const tile = label(move.action.tile);
    const first = move.firstPlay;
    add('C1', move.key, `${tile} fits on the ${move.endName}.`);
    add('C2', move.key, first.points > 0 ? `Playing ${tile} here makes the open ends total ${first.openEndTotal}, so it scores ${first.points}.` : `Playing ${tile} here makes the open ends total ${first.openEndTotal}, so it scores nothing.`);
    if (!move.firstPlayEndsHand) {
      // A play that goes out ends the hand: it does not earn "another action", so neither C3 nor C4 describes it.
      if (first.earnsExtraTurn) add('C3', move.key, `${tile} ${first.points > 0 ? 'scores' : 'is a double'}, so it earns you another action: a play if you have one, otherwise a forced draw or pass.`);
      else add('C4', move.key, `${tile} neither scores nor is a double, so your turn ends.`);
    }
    // C5: only for a first play that earns another action and then has no follow-up while the pile still has drawable tiles
    const forcedRightAfter = move.leaves.some((leaf) => leaf.kind === 'forced_draw' && leaf.plays.length === 1);
    if (forcedRightAfter && first.earnsExtraTurn) add('C5', move.key, `After ${tile} you have no legal play, so you must draw.`);
    const witness = move.bestWitness;
    if (witness && witness.plays.length >= 2) add('C6', move.key, `You can play ${witness.plays.map((p) => label(p.tile)).join(', then ')} this turn.`);
    // C7 only with an actual witness: at least one real play
    if (witness && witness.plays.length >= 1) add('C7', move.key, `From ${tile} you can score at least ${playPts(witness.points)} this turn (${NO_BONUS}): ${sequenceText(witness.plays)}.`);
    if (move.exactMaxPoints !== null) add('C8', move.key, `No sequence of your own plays starting with ${tile} scores more than ${playPts(move.exactMaxPoints)} this turn (${NO_BONUS}).`);
    if (move.goOutWitness) {
      const w = move.goOutWitness;
      add('C10', move.key, `You can go out this turn by playing ${w.plays.map((p) => label(p.tile)).join(', then ')}.`);
      const last = w.plays[w.plays.length - 1];
      const noDrawablePile = evaluation.unseenNow.drawablePileCount === 0;
      if (noDrawablePile || (last.points === 0 && !isDouble(last.tile))) {
        add('C12', move.key, noDrawablePile ? `Your last tile (${label(last.tile)}) can go out because only the ${evaluation.unseenNow.lockedTileCount} locked tiles remain in the pile.` : `Your last tile (${label(last.tile)}) neither scores nor is a double, so playing it ends the hand.`);
      }
    }
    if (move.provablyCannotGoOut === true) add('C11', move.key, `From ${tile} no sequence of your own plays goes out.`);
    // C13: only a leaf with no forced draw
    if (witness && witness.kind === 'turn_end') {
      add('C13', move.key, `After this sequence you would hold ${witness.rackAfter.map(label).join(', ') || 'no tiles'}; the open ends would be ${witness.openEndsAfter.join(' and ')}.`);
    }
    const after = evaluation.unseenAfterFirstPlay[move.key];
    add('C14', move.key, `${after.fitting.length} of the ${after.unseen.length} tiles you can't see would fit an open end after ${tile}. They include your opponent's tiles, the draw pile and the ${after.lockedTileCount} locked tiles; your opponent holds between ${after.opponentHoldsBounds.min} and ${after.opponentHoldsBounds.max} of the fitting ones.`);
    add('C15', move.key, after.maxSingleScore > 0 ? `No tile you can't see would score more than ${pts(after.maxSingleScore)} with a single play on these ends.` : `No tile you can't see would score with a single play on these ends.`);
  }

  // C9: a lower-bound witness for A against an exhaustive, exact ceiling for B. Withheld when B could go out, because
  // B's total hand score would then include a bonus this comparison cannot see.
  for (const a of evaluation.moves) {
    for (const b of evaluation.moves) {
      if (a === b || b.exactMaxPoints === null || b.goOutWitness || !a.bestWitness) continue;
      if (a.bestWitness.points > b.exactMaxPoints) {
        add('C9', `${a.key}|${b.key}`, `From ${label(a.action.tile)} you can score at least ${playPts(a.bestWitness.points)}. From ${label(b.action.tile)} you cannot score more than ${playPts(b.exactMaxPoints)} (neither counts any go-out bonus).`);
      }
    }
  }
  return claims;
}

/** Phrases that assert quality, prediction or risk. No claim text and no lesson copy built on claims may use them. */
export const BANNED_CLAIM_PHRASES = /\b(best|better|worse|safe|safer|safest|risk|risky|riskier|wins?|winning|expected|likely|probably|should|good move|bad move|playable|live tiles?)\b/i;

// ─── Player view ────────────────────────────────────────────

export interface PlayerView {
  viewerId: string;
  rack: string[];
  board: BoardState | null;
  opponentTileCount: number;
  drawablePileCount: number;
  lockedTileCount: number;
  scores: Record<string, number>;
  toMove: string;
  handNumber: number;
  unseenIdentities: string[];
}

/** Everything the viewer may see, and nothing else. Hidden identities (opponent rack, pile order, dead tiles) are absent. */
export function projectPlayerView(state: GameState, viewerId: string): PlayerView {
  const opponentId = state.playerIds.find((id) => id !== viewerId)!;
  const rack = state.players[viewerId].hand;
  const known = new Set([...collectPhysicalTilesFromBoard(state.board), ...rack].map(tileKey));
  return {
    viewerId,
    rack: rack.map(label).sort(),
    board: state.board,
    opponentTileCount: state.players[opponentId].hand.length,
    drawablePileCount: Math.max(0, state.boneyard.length - state.config.deadTileCount),
    lockedTileCount: state.config.deadTileCount,
    scores: Object.fromEntries(state.playerIds.map((id) => [id, state.players[id].score])),
    toMove: state.playerIds[state.currentPlayerIndex],
    handNumber: state.handNumber,
    unseenIdentities: ALL_TILES.filter((tile) => !known.has(tileKey(tile))).map(label).sort(),
  };
}
