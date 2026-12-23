/**
 * Example positions where the four Solo Fritz tiers choose differently (data only; generated from seeded self-play,
 * picks recorded from chooseBotMove in node-budget mode). Each position holds only what a player sees: the public
 * board, the bot's own hand, public counts and scores. The opponent's tiles are never part of a fixture.
 * 'immediate' is the points the chosen move scores at once.
 */
import type { BoardState, Tile } from '../../types.ts';

export interface TierExample {
  readonly name: string;
  readonly position: {
    board: BoardState;
    botHand: Tile[];
    youCount: number;
    boneyardCount: number;
    botScore: number;
    youScore: number;
    handNumber: number;
    turnIndex: number;
    knownMissing?: number[];
  };
  readonly picks: Record<'casual' | 'standard' | 'hard' | 'master', string>;
  readonly immediate: Record<'casual' | 'standard' | 'hard' | 'master', number>;
}

export const TIER_EXAMPLE_POSITIONS: readonly TierExample[] = [
  {
    name: "A: 12 tiles in play, bot ahead 53-29 (four tiers, four different moves)",
    position: {"board":{"mainLine":[{"tile":{"low":4,"high":6},"orientation":"horizontal-normal"},{"tile":{"low":1,"high":6},"orientation":"horizontal-flipped"}],"leftEnd":4,"rightEnd":1,"leftEndIsDouble":false,"rightEndIsDouble":false,"hubDoubles":[]},"botHand":[{"low":1,"high":1},{"low":3,"high":5},{"low":0,"high":4},{"low":3,"high":4},{"low":0,"high":1}],"youCount":7,"boneyardCount":14,"botScore":53,"youScore":29,"handNumber":6,"turnIndex":2},
    picks: {"casual":"0-4@left","standard":"1-1@right","hard":"3-4@left","master":"0-1@right"},
    immediate: {"casual":0,"standard":0,"hard":0,"master":0},
  },
  {
    name: "B: two tiles on the board, bot ahead 45-14 (three different moves)",
    position: {"board":{"mainLine":[{"tile":{"low":1,"high":4},"orientation":"horizontal-normal"},{"tile":{"low":4,"high":5},"orientation":"horizontal-normal"}],"leftEnd":1,"rightEnd":5,"leftEndIsDouble":false,"rightEndIsDouble":false,"hubDoubles":[]},"botHand":[{"low":1,"high":3},{"low":5,"high":5},{"low":0,"high":5},{"low":2,"high":5},{"low":0,"high":4},{"low":2,"high":4},{"low":4,"high":4}],"youCount":5,"boneyardCount":14,"botScore":45,"youScore":14,"handNumber":3,"turnIndex":3},
    picks: {"casual":"5-5@right","standard":"2-5@right","hard":"1-3@left","master":"1-3@left"},
    immediate: {"casual":0,"standard":0,"hard":0,"master":0},
  },
  {
    name: "C: fresh hand, 0-1 score (three different moves)",
    position: {"board":{"mainLine":[{"tile":{"low":0,"high":5},"orientation":"horizontal-normal"},{"tile":{"low":3,"high":5},"orientation":"horizontal-flipped"}],"leftEnd":0,"rightEnd":3,"leftEndIsDouble":false,"rightEndIsDouble":false,"hubDoubles":[]},"botHand":[{"low":4,"high":6},{"low":3,"high":3},{"low":1,"high":3},{"low":2,"high":5},{"low":4,"high":5},{"low":0,"high":3},{"low":0,"high":0}],"youCount":5,"boneyardCount":14,"botScore":0,"youScore":1,"handNumber":1,"turnIndex":3},
    picks: {"casual":"1-3@right","standard":"0-0@left","hard":"0-3@left","master":"0-0@left"},
    immediate: {"casual":0,"standard":0,"hard":0,"master":0},
  },
];
