/**
 * Solo Fritz tier personality (owner-approved 2026-12-23): the four tiers differ by STYLE first, blunder rate second.
 *
 *   Rookie   greedy immediate score; no defence; never reads the opponent's missing numbers; no look-ahead.
 *   Standard blocks obvious scores, keeps its hand mobile, reads missing numbers.
 *   Elite    plans chains and defends.
 *   Master   endgame search plus the draw evidence (missing pips); never random.
 *
 * The positions below are plain data (public board, own hand, public counts and public evidence). The opponent's hand
 * is blanked by toBotVisibleState before any tier looks at it, so no fixture claims or needs hidden information.
 */
import { describe, expect, it } from 'vitest';
import type { BoardState, Move, Tile } from '../../types.ts';
import type { BotMatchState } from '../match/runtime/botEngine.ts';
import { chooseBotMove, getTierProfile, toBotVisibleState, type BotDifficulty } from './botHeuristics.ts';
import { TIER_EXAMPLE_POSITIONS, type TierExample } from './tierPersonality.fixtures.ts';

const t = (low: number, high: number): Tile => ({ low, high });

function stateOf(args: {
  board: BoardState;
  botHand: Tile[];
  youCount: number;
  boneyardCount: number;
  botScore: number;
  youScore: number;
  handNumber: number;
  turnIndex: number;
  knownMissing?: number[];
}): BotMatchState {
  const all: Tile[] = [];
  for (let h = 0; h <= 6; h++) for (let l = 0; l <= h; l++) all.push(t(l, h));
  const placed = new Set(args.board.mainLine.map((p) => `${p.tile.low}|${p.tile.high}`));
  const mine = new Set(args.botHand.map((x) => `${x.low}|${x.high}`));
  const rest = all.filter((x) => !placed.has(`${x.low}|${x.high}`) && !mine.has(`${x.low}|${x.high}`));
  // Which unseen tiles are in the opponent's hand or the boneyard is never read by the bot, so any split will do.
  const youHand = rest.slice(0, args.youCount);
  const boneyard = rest.slice(args.youCount, args.youCount + args.boneyardCount);
  return {
    players: {
      bot: { hand: args.botHand, score: args.botScore },
      you: { hand: youHand, score: args.youScore },
    },
    board: args.board,
    boneyard,
    deadTiles: boneyard.slice(-2),
    handOpen: true,
    currentPlayer: 'bot',
    consecutivePasses: 0,
    handNumber: args.handNumber,
    turnIndex: args.turnIndex,
    handOver: false,
    gameOver: false,
    winnerId: null,
    winningScore: 60,
    lastHandWinner: null,
    lastHandReason: null,
    dealSize: 7,
    opponentPassedOnEnds: [],
    opponentDrawCount: 0,
    opponentKnownMissing: args.knownMissing ?? [],
    opponentMissingEvidence: (args.knownMissing ?? []).map((pip) => ({
      pip,
      handNumber: args.handNumber,
      turnIndex: args.turnIndex,
    })),
  };
}

const key = (m: Move | undefined): string => (m?.tile ? `${m.tile.low}-${m.tile.high}@${m.position ?? ''}` : (m?.type ?? 'none'));
const pickOf = (s: BotMatchState, tier: BotDifficulty): string => key(chooseBotMove(toBotVisibleState(s), tier)?.move);

const buildExample = (e: TierExample, knownMissing?: number[]): BotMatchState =>
  stateOf({ ...e.position, knownMissing: knownMissing ?? e.position.knownMissing });

describe('tier profile', () => {
  it('Rookie reads no opponent evidence, defends against nothing and plans nothing', () => {
    expect(getTierProfile('casual').style).toEqual({
      blocksScores: false,
      tracksMissingNumbers: false,
      plansChains: false,
      searchesEndgame: false,
    });
  });

  it('each tier up adds a skill and none loses one', () => {
    const order: BotDifficulty[] = ['casual', 'standard', 'hard', 'master'];
    const count = (d: BotDifficulty) => Object.values(getTierProfile(d).style).filter(Boolean).length;
    for (let i = 1; i < order.length; i++) expect(count(order[i])).toBeGreaterThan(count(order[i - 1]));
    expect(getTierProfile('standard').style).toMatchObject({ blocksScores: true, tracksMissingNumbers: true, plansChains: false });
    expect(getTierProfile('hard').style).toMatchObject({ plansChains: true, searchesEndgame: false });
    expect(getTierProfile('master').style.searchesEndgame).toBe(true);
  });

  it('no tier picks a pure random move any more, and Master is never random at all', () => {
    for (const d of ['casual', 'standard', 'hard', 'master'] as const) {
      expect(getTierProfile(d).select.pRandom).toBe(0);
    }
    expect(getTierProfile('master').select.pBest).toBe(1);
    expect(getTierProfile('master').select.poolSize).toBe(1);
  });

  it('lapses shrink with tier', () => {
    const lapse = (d: BotDifficulty) => 1 - getTierProfile(d).select.pBest;
    expect(lapse('casual')).toBeGreaterThan(lapse('standard'));
    expect(lapse('standard')).toBeGreaterThan(lapse('hard'));
    expect(lapse('hard')).toBeGreaterThan(lapse('master'));
  });
});

describe('opponent missing numbers', () => {
  // Public evidence: the opponent had to draw while 2 was open, so it held no 2. Standard and Elite weigh that in their
  // threat estimate and change their move; Rookie must not.
  const base = {
    board: {
      mainLine: [
        { tile: t(0, 5), orientation: 'horizontal-normal' as const },
        { tile: t(2, 5), orientation: 'horizontal-flipped' as const },
      ],
      leftEnd: 0,
      rightEnd: 2,
      leftEndIsDouble: false,
      rightEndIsDouble: false,
      hubDoubles: [],
    },
    botHand: [t(0, 0), t(4, 6), t(2, 4), t(0, 2), t(2, 6), t(1, 6), t(4, 5)],
    youCount: 5,
    boneyardCount: 14,
    botScore: 12,
    youScore: 4,
    handNumber: 3,
    turnIndex: 3,
  };

  it('Standard and Elite change their move when the opponent is known to hold no 2', () => {
    const without = stateOf(base);
    const withEvidence = stateOf({ ...base, knownMissing: [2] });
    for (const tier of ['standard', 'hard'] as const) {
      expect(pickOf(withEvidence, tier), tier).not.toBe(pickOf(without, tier));
    }
  });

  it('Rookie plays the same move whatever the opponent is known to be missing', () => {
    const without = pickOf(stateOf(base), 'casual');
    for (let pip = 0; pip <= 6; pip++) {
      expect(pickOf(stateOf({ ...base, knownMissing: [pip] }), 'casual'), `missing ${pip}`).toBe(without);
    }
  });
});

describe('tiers choose different moves on the same position', () => {
  const styleOf = (s: BotMatchState, tier: BotDifficulty): string =>
    key(chooseBotMove(toBotVisibleState(s), tier, { noLapses: true })?.move);

  it('has three example positions, each with at least three distinct tier choices', () => {
    expect(TIER_EXAMPLE_POSITIONS).toHaveLength(3);
    for (const e of TIER_EXAMPLE_POSITIONS) {
      const picks = (['casual', 'standard', 'hard', 'master'] as const).map((d) => styleOf(buildExample(e), d));
      expect(new Set(picks).size, e.name).toBeGreaterThanOrEqual(3);
    }
  });

  for (const e of TIER_EXAMPLE_POSITIONS) {
    it(`pins every tier's top-ranked (style) choice, and the live pick equals it: ${e.name}`, { timeout: 60_000 }, () => {
      const s = buildExample(e);
      for (const d of ['casual', 'standard', 'hard', 'master'] as const) {
        expect(styleOf(s, d), `${e.name} / ${d} style`).toBe(e.picks[d]);
        expect(pickOf(s, d), `${e.name} / ${d} live`).toBe(e.picks[d]);
      }
    });
  }

  it('switching the lapse roll off never changes Master (it never lapses)', () => {
    for (const e of TIER_EXAMPLE_POSITIONS) {
      const s = buildExample(e);
      expect(pickOf(s, 'master')).toBe(styleOf(s, 'master'));
    }
  });
});
