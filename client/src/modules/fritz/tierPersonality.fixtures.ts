/**
 * Example positions where the four Solo Fritz tiers choose differently (data only; found by seeded self-play).
 * Each position holds only what a player sees: the public board, the bot's own hand, public counts and scores. The
 * opponent's tiles are never part of a fixture.
 *
 * 'picks' are each tier's TOP-RANKED move, i.e. its style with the seeded lapse roll switched off
 * (chooseBotMove(..., { noLapses: true })). In these three positions the live pick (lapse roll on) is the same move
 * for every tier, which the test also pins, so no listed pick is a lapse.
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
}

export const TIER_EXAMPLE_POSITIONS: readonly TierExample[] = [
  {
    name: "A: nine tiles in play, bot trails 0-2 (four tiers, four moves)",
    position: {"board":{"mainLine":[{"tile":{"low":0,"high":1},"orientation":"horizontal-normal"},{"tile":{"low":1,"high":4},"orientation":"horizontal-normal"},{"tile":{"low":0,"high":4},"orientation":"horizontal-flipped"},{"tile":{"low":0,"high":5},"orientation":"horizontal-normal"},{"tile":{"low":5,"high":6},"orientation":"horizontal-normal"}],"leftEnd":0,"rightEnd":6,"leftEndIsDouble":false,"rightEndIsDouble":false,"hubDoubles":[]},"botHand":[{"low":2,"high":2},{"low":4,"high":6},{"low":1,"high":2},{"low":3,"high":6},{"low":0,"high":2},{"low":0,"high":0}],"youCount":3,"boneyardCount":14,"botScore":0,"youScore":2,"handNumber":1,"turnIndex":8},
    picks: {"casual":"4-6@right","standard":"3-6@right","hard":"0-2@left","master":"0-0@left"},
  },
  {
    name: "B: eleven tiles in play, bot trails 0-3 (four tiers, four moves)",
    position: {"board":{"mainLine":[{"tile":{"low":2,"high":4},"orientation":"horizontal-normal"},{"tile":{"low":4,"high":6},"orientation":"horizontal-normal"},{"tile":{"low":1,"high":6},"orientation":"horizontal-flipped"}],"leftEnd":2,"rightEnd":1,"leftEndIsDouble":false,"rightEndIsDouble":false,"hubDoubles":[]},"botHand":[{"low":1,"high":4},{"low":5,"high":6},{"low":1,"high":2},{"low":0,"high":2},{"low":1,"high":1},{"low":4,"high":5},{"low":0,"high":4}],"youCount":4,"boneyardCount":14,"botScore":0,"youScore":3,"handNumber":1,"turnIndex":4},
    picks: {"casual":"1-4@right","standard":"1-2@left","hard":"0-2@left","master":"1-1@right"},
  },
  {
    name: "C: twelve tiles in play, bot ahead 45-14 (three different moves)",
    position: {"board":{"mainLine":[{"tile":{"low":1,"high":4},"orientation":"horizontal-normal"},{"tile":{"low":4,"high":5},"orientation":"horizontal-normal"}],"leftEnd":1,"rightEnd":5,"leftEndIsDouble":false,"rightEndIsDouble":false,"hubDoubles":[]},"botHand":[{"low":1,"high":3},{"low":5,"high":5},{"low":0,"high":5},{"low":2,"high":5},{"low":0,"high":4},{"low":2,"high":4},{"low":4,"high":4}],"youCount":5,"boneyardCount":14,"botScore":45,"youScore":14,"handNumber":3,"turnIndex":3},
    picks: {"casual":"5-5@right","standard":"2-5@right","hard":"1-3@left","master":"1-3@left"},
  },
];
