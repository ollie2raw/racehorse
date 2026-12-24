import {
  applyMove,
  canDraw,
  chooseOfficialFritzDecision,
  drawOne,
  getLegalMoves,
  isOptimalOfficialFritzPlay,
  type FritzTier,
} from '@racehorse/game-core';
import type { RankedDealSnapshot, RankedMoveSequenceEntry } from '../ghost/rankedDealAuthority';
import { buildHandState, tileKey } from './rankedDealSelfPlay';

/**
 * Test scaffolding for the rated-bot authority tests: drives a whole game from a deal snapshot in which
 * the human seat plays its first legal move and the bot seat plays by the chosen strategy.
 *  - 'official': the official Fritz policy for `tier` (what an honest policy-exact client would send).
 *  - 'weak': a LEGAL move that is not a top-scoring official play whenever one exists (the forged line).
 */
export type RatedBotStrategy = 'official' | 'weak';

export function playRatedBotGame(
  snapshot: RankedDealSnapshot,
  options: { tier: FritzTier; botStrategy: RatedBotStrategy; judgeTier?: FritzTier },
): {
  moveLog: RankedMoveSequenceEntry[];
  playerScore: number;
  opponentScore: number;
  botPlays: number;
  weakBotPlays: number;
  /** Bot plays that are not top-scoring under `judgeTier` (default: `tier`). */
  judgeDeviations: number;
} {
  let state = buildHandState(snapshot, null, 1);
  const moveLog: RankedMoveSequenceEntry[] = [];
  let botPlays = 0;
  let weakBotPlays = 0;
  let judgeDeviations = 0;
  let guard = 0;
  while (!state.gameOver && guard < 4000) {
    guard += 1;
    if (state.handOver) {
      state = buildHandState(snapshot, state, state.handNumber + 1);
      continue;
    }
    const actorId = state.playerIds[state.currentPlayerIndex] as 'you' | 'bot';
    const actor = actorId === 'you' ? 'you' : 'opponent';
    const plays = getLegalMoves(state, actorId).filter((move) => move.type === 'play');
    let chosen = plays[0];
    if (actorId === 'bot' && plays.length > 0) {
      const official = chooseOfficialFritzDecision({ state, participantId: 'bot', tier: options.tier });
      const optimalFallback = plays.find(
        (move) =>
          move.type === 'play' &&
          official.kind === 'play' &&
          move.tile.low === official.tile.low &&
          move.tile.high === official.tile.high &&
          move.position === official.position,
      );
      const weak = plays.find(
        (move) =>
          move.type === 'play' &&
          !isOptimalOfficialFritzPlay({
            state,
            participantId: 'bot',
            tier: options.tier,
            tile: move.tile,
            position: move.position,
          }),
      );
      chosen = options.botStrategy === 'weak' && weak ? weak : optimalFallback ?? plays[0];
      botPlays += 1;
      if (chosen === weak && weak) weakBotPlays += 1;
      if (
        chosen.type === 'play' &&
        !isOptimalOfficialFritzPlay({
          state,
          participantId: 'bot',
          tier: options.judgeTier ?? options.tier,
          tile: chosen.tile,
          position: chosen.position,
        })
      ) {
        judgeDeviations += 1;
      }
    }
    if (chosen && chosen.type === 'play') {
      moveLog.push({
        turn: moveLog.length + 1,
        actor,
        action: 'play',
        tile: tileKey(chosen.tile),
        position: chosen.position,
      });
      state = applyMove(state, actorId, chosen).state;
      continue;
    }
    if (canDraw(state, actorId)) {
      moveLog.push({ turn: moveLog.length + 1, actor, action: 'draw', tile: null, position: null });
      state = drawOne(state, actorId).state;
      continue;
    }
    moveLog.push({ turn: moveLog.length + 1, actor, action: 'pass', tile: null, position: null });
    state = applyMove(state, actorId, { type: 'pass' }).state;
  }
  if (!state.gameOver) throw new Error('Rated bot driver failed to finish the game.');
  return {
    moveLog,
    playerScore: state.players.you.score,
    opponentScore: state.players.bot.score,
    botPlays,
    weakBotPlays,
    judgeDeviations,
  };
}
