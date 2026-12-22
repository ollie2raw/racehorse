import { describe, expect, it } from 'vitest';
import {
  applyMove,
  computeGoOutBonusPoints,
  createDeterministicRandom,
  createInitialState,
  getLegalMoves,
  getOpenEnds,
  shuffleDeterministically,
  simulatePlacement,
  tileKey,
  type GameState,
  type PlacementPosition,
  type Tile,
} from '@racehorse/game-core';
import fixtures from './__fixtures__/phase21Certificates.json';
import { checkCanonicalPositionCertificate, type CanonicalPositionCertificateV1 } from './canonicalPosition.ts';
import {
  BANNED_CLAIM_PHRASES,
  APPROVED_CLAIM_IDS,
  buildClaims,
  describeEnd,
  evaluateOwnTurn,
  projectPlayerView,
  type Claim,
} from './exactFactEvaluator.ts';

const certs = fixtures as unknown as CanonicalPositionCertificateV1[];
const t = (a: number, b: number): Tile => (a <= b ? { low: a, high: b } : { low: b, high: a });
const label = (tile: Tile) => `${Math.min(tile.low, tile.high)}-${Math.max(tile.low, tile.high)}`;

function certified(id: string): { state: GameState; viewerId: string } {
  const cert = certs.find((c) => c.positionId === id)!;
  const result = checkCanonicalPositionCertificate(structuredClone(cert));
  expect(result.failures, `${id} must certify before it is evaluated`).toEqual([]);
  return { state: result.replayed!, viewerId: cert.viewerId };
}

/** Moves every identity the viewer cannot see (opponent rack, drawable pile, dead tail) to a new place, keeping counts. */
function reassignHidden(state: GameState, viewerId: string, seed: string): GameState {
  const opponentId = state.playerIds.find((id) => id !== viewerId)!;
  const hidden: Tile[] = [...state.players[opponentId].hand, ...state.boneyard];
  const shuffled = shuffleDeterministically(hidden, createDeterministicRandom(seed));
  const k = state.players[opponentId].hand.length;
  const boneyard = shuffled.slice(k);
  return {
    ...state,
    players: { ...state.players, [opponentId]: { ...state.players[opponentId], hand: shuffled.slice(0, k) } },
    boneyard,
    deadTiles: boneyard.slice(boneyard.length - state.config.deadTileCount),
  };
}

const IDS = ['s667i12', 's553i6', 's658i6', 's23i6', 's230i6', 's118i3', 's152i3'];
const stable = (value: unknown) => JSON.stringify(value);

describe('hidden-information invariance (player-facing facts must not depend on the opponent rack, pile or dead tiles)', () => {
  it.each(IDS)('%s: view, evaluation and claims are identical under 12 reassignments of the hidden tiles', (id) => {
    const { state, viewerId } = certified(id);
    const baseEval = evaluateOwnTurn(state, viewerId);
    const baseView = stable(projectPlayerView(state, viewerId));
    const baseClaims = stable(buildClaims(baseEval));
    let changedSomething = false;
    for (let n = 0; n < 12; n += 1) {
      const other = reassignHidden(state, viewerId, `${id}:${n}`);
      const opponentId = state.playerIds.find((p) => p !== viewerId)!;
      if (stable(other.players[opponentId].hand) !== stable(state.players[opponentId].hand)) changedSomething = true;
      expect(stable(projectPlayerView(other, viewerId))).toBe(baseView);
      const evaluation = evaluateOwnTurn(other, viewerId);
      expect(stable(evaluation)).toBe(stable(baseEval));
      expect(stable(buildClaims(evaluation))).toBe(baseClaims);
    }
    expect(changedSomething, 'the reassignment must actually move hidden tiles').toBe(true);
  });

  it('the player view never contains a hidden identity as a located tile', () => {
    const { state, viewerId } = certified('s667i12');
    const opponentId = state.playerIds.find((p) => p !== viewerId)!;
    const view = JSON.stringify(projectPlayerView(state, viewerId));
    expect(view).not.toContain('"opponentRack"');
    expect(Object.keys(projectPlayerView(state, viewerId))).not.toContain('boneyard');
    expect(state.players[opponentId].hand).toHaveLength(projectPlayerView(state, viewerId).opponentTileCount);
  });
});

describe('s667i12: the unseen-tile model (Phase 2.1 §1)', () => {
  const { state, viewerId } = certified('s667i12');
  const evaluation = evaluateOwnTurn(state, viewerId);
  const after = (key: string) => evaluation.unseenAfterFirstPlay[key];

  it('the viewer holds 0-1 and 0-4; 15 identities are unseen = opponent 1 + drawable pile 12 + 2 locked', () => {
    expect(projectPlayerView(state, viewerId).rack).toEqual(['0-1', '0-4']);
    const facts = after('0-1@left');
    expect(facts.unseen).toHaveLength(15);
    expect([facts.opponentTileCount, facts.drawablePileCount, facts.lockedTileCount]).toEqual([1, 12, 2]);
  });

  it('0-1 on the left leaves ends 1 and 1: exactly one unseen identity (1-1) fits; it may or may not be live', () => {
    const facts = after('0-1@left');
    expect(facts.fitting).toEqual(['1-1']);
    expect(facts.liveBounds).toEqual({ min: 0, max: 1 });
    expect(facts.opponentHoldsBounds).toEqual({ min: 0, max: 1 });
  });

  it('0-1 on the right: 0-0 and 0-6 fit, and in this deal 0-0 is DEAD (fitting is not playable)', () => {
    const facts = after('0-1@right');
    expect(facts.fitting).toEqual(['0-0', '0-6']);
    expect(facts.liveBounds).toEqual({ min: 0, max: 2 });
    // authoring view only, never shown to a player
    expect(state.deadTiles.map(label)).toContain('0-0');
  });

  it('0-4 on the left: five identities fit', () => {
    expect(after('0-4@left').fitting).toEqual(['1-1', '2-4', '4-4', '4-5', '4-6']);
  });

  it('the simple "a half equals an open end" rule agrees with the engine probe for every unseen tile on every first play', () => {
    for (const move of evaluation.moves) {
      const board = simulatePlacement(state.board, move.action.tile, move.action.position);
      const ends = new Set(getOpenEnds(board).map((end) => end.matchValue));
      const facts = after(move.key);
      for (const identity of facts.unseen) {
        const [low, high] = identity.split('-').map(Number);
        expect(facts.fitting.includes(identity), `${identity} after ${move.key}`).toBe(ends.has(low) || ends.has(high));
      }
    }
  });

  it('no emitted claim calls a tile live or playable, or judges a move', () => {
    for (const claim of buildClaims(evaluation)) expect(claim.text, claim.text).not.toMatch(BANNED_CLAIM_PHRASES);
  });
});

/** An independent oracle: plain recursion over `getLegalMoves` / `applyMove`, points from score differences. */
function oracle(state: GameState, viewerId: string) {
  const opponentId = state.playerIds.find((id) => id !== viewerId)!;
  const results: Record<string, { max: number; out: boolean; draw: boolean }> = {};
  const start = state.players[viewerId].score;
  const first = getLegalMoves(state, viewerId).filter((m) => m.type === 'play');
  for (const move of first) {
    const key = `${label((move as { tile: Tile }).tile)}@${(move as { position: PlacementPosition }).position}`;
    const record = { max: 0, out: false, draw: false };
    const go = (s: GameState, m: ReturnType<typeof getLegalMoves>[number]): void => {
      const r = applyMove(s, viewerId, m);
      if (r.forcedDraw) {
        record.draw = true;
        record.max = Math.max(record.max, scoreOf(s, m));
        return;
      }
      const ns = r.state;
      if (ns.handOver && ns.players[viewerId].hand.length === 0) {
        record.out = true;
        const bonus = computeGoOutBonusPoints(s.players[opponentId].hand, s.config);
        record.max = Math.max(record.max, ns.players[viewerId].score - start - bonus);
        return;
      }
      if (ns.handOver || ns.playerIds[ns.currentPlayerIndex] !== viewerId) {
        record.max = Math.max(record.max, ns.players[viewerId].score - start);
        return;
      }
      const follow = getLegalMoves(ns, viewerId).filter((x) => x.type === 'play');
      if (follow.length === 0) {
        record.max = Math.max(record.max, ns.players[viewerId].score - start);
        return;
      }
      for (const f of follow) go(ns, f);
    };
    const scoreOf = (s: GameState, m: ReturnType<typeof getLegalMoves>[number]) => applyMove(s, viewerId, m).state.players[viewerId].score - start;
    go(state, move);
    results[key] = record;
  }
  return results;
}

describe('evaluator agrees with an independent oracle on the fixtures', () => {
  it.each(IDS)('%s: maximum points, go-out possibility and forced-draw leaves per first play', (id) => {
    const { state, viewerId } = certified(id);
    const evaluation = evaluateOwnTurn(state, viewerId);
    const expected = oracle(state, viewerId);
    expect(evaluation.moves.map((m) => m.key).sort()).toEqual(Object.keys(expected).sort());
    for (const move of evaluation.moves) {
      const o = expected[move.key];
      expect(move.bestWitness!.points, `${id} ${move.key} lower bound`).toBe(o.max);
      expect(Boolean(move.goOutWitness), `${id} ${move.key} go-out`).toBe(o.out);
      expect(move.hasForcedDrawLeaf, `${id} ${move.key} forced draw`).toBe(o.draw);
    }
  });
});

// ─── Synthetic positions for the exactness rules ─────────────

const ALL: Tile[] = [];
for (let low = 0; low <= 6; low += 1) for (let high = low; high <= 6; high += 1) ALL.push({ low, high });

function build(boardSteps: Array<[Tile, PlacementPosition]>, rack: Tile[], drawable: number): { state: GameState; viewerId: string } {
  let board = null as ReturnType<typeof simulatePlacement> | null;
  for (const [tile, position] of boardSteps) board = simulatePlacement(board, tile, position);
  const used = new Set([...boardSteps.map(([x]) => tileKey(x)), ...rack.map(tileKey)]);
  const remaining = ALL.filter((x) => !used.has(tileKey(x)));
  const pile = drawable + 2;
  const opponentCount = remaining.length - pile;
  const base = createInitialState(['A', 'B']);
  const state: GameState = {
    ...base,
    board,
    handOpen: true,
    handNumber: 1,
    currentPlayerIndex: 0,
    players: { A: { id: 'A', hand: rack, score: 0 }, B: { id: 'B', hand: remaining.slice(0, opponentCount), score: 0 } },
    boneyard: remaining.slice(opponentCount),
    deadTiles: remaining.slice(remaining.length - 2),
    handStarters: ['A'],
  };
  return { state, viewerId: 'A' };
}

const claimIds = (claims: Claim[]) => claims.map((c) => c.id);
const forMove = (claims: Claim[], key: string) => claims.filter((c) => c.subject === key || c.subject.split('|').includes(key));

describe('exactness rules', () => {
  // main line 2-4 (ends 2 and 4). 3-4 on the right makes 2+3=5: a scoring play that keeps the turn.
  // 2-6 on the left makes 6+4=10. After 3-4 the 5-5 cannot be played, so a forced draw follows when the pile has tiles.
  const rack = [t(3, 4), t(2, 6), t(5, 5)];

  it('a first play that does not score and is not a double ends the turn (C4); a scoring play or a double keeps it (C3)', () => {
    const { state, viewerId } = build([[t(2, 3), 'left']], [t(3, 3), t(1, 3), t(2, 6)], 5);
    const evaluation = evaluateOwnTurn(state, viewerId);
    const claims = buildClaims(evaluation);
    const byKey = Object.fromEntries(evaluation.moves.map((m) => [m.key, m]));
    expect(byKey['1-3@right'].firstPlay.earnsExtraTurn).toBe(false); // 2+1 = 3
    expect(claimIds(forMove(claims, '1-3@right'))).toContain('C4');
    expect(byKey['3-3@right'].firstPlay.earnsExtraTurn).toBe(true); // a double that does not score
    expect(byKey['3-3@right'].firstPlay.points).toBe(0);
    expect(claimIds(forMove(claims, '3-3@right'))).toContain('C3');
    // a non-scoring, non-double first play must never be described as keeping the turn
    expect(forMove(claims, '1-3@right').some((c) => c.id === 'C3')).toBe(false);
  });

  it('a forced-draw leaf is a lower bound only: no C8, no C11, no C9 against it, but C5 and C7 hold', () => {
    const { state, viewerId } = build([[t(2, 4), 'left']], [t(3, 4), t(5, 5), t(1, 1)], 6);
    const evaluation = evaluateOwnTurn(state, viewerId);
    const claims = buildClaims(evaluation);
    const move = evaluation.moves.find((m) => m.key === '3-4@right')!;
    expect(move.leaves.some((l) => l.kind === 'forced_draw')).toBe(true);
    expect(move.exactMaxPoints).toBeNull();
    expect(move.provablyCannotGoOut).toBeNull();
    const own = forMove(claims, '3-4@right').map((c) => c.id);
    expect(own).toContain('C5');
    expect(own).toContain('C7');
    expect(own).not.toContain('C8');
    expect(own).not.toContain('C11');
    // nobody can be "compared against" a move whose ceiling is unknown
    expect(claims.filter((c) => c.id === 'C9' && c.subject.endsWith('|3-4@right'))).toEqual([]);
  });

  it('with an empty drawable pile the same position has no forced draw and the ceiling is exact (C8)', () => {
    const { state, viewerId } = build([[t(2, 4), 'left']], rack, 0);
    const evaluation = evaluateOwnTurn(state, viewerId);
    const move = evaluation.moves.find((m) => m.key === '3-4@right')!;
    expect(move.hasForcedDrawLeaf).toBe(false);
    expect(move.exactMaxPoints).toBe(move.bestWitness!.points);
    expect(claimIds(forMove(buildClaims(evaluation), '3-4@right'))).toContain('C8');
  });

  it('C9 needs a witness for one move and an exact ceiling for the other', () => {
    const { state, viewerId } = build([[t(2, 4), 'left']], rack, 0);
    const evaluation = evaluateOwnTurn(state, viewerId);
    const comparisons = buildClaims(evaluation).filter((c) => c.id === 'C9');
    expect(comparisons.map((c) => c.subject)).toContain('2-6@left|3-4@right');
    for (const claim of comparisons) {
      const [a, b] = claim.subject.split('|').map((k) => evaluation.moves.find((m) => m.key === k)!);
      expect(b.exactMaxPoints).not.toBeNull();
      expect(a.bestWitness!.points).toBeGreaterThan(b.exactMaxPoints!);
    }
  });

  it('a truncated search proves nothing: no exact ceiling, no "cannot go out"', () => {
    const { state, viewerId } = build([[t(2, 4), 'left']], rack, 0);
    const evaluation = evaluateOwnTurn(state, viewerId, { maxNodes: 1 });
    expect(evaluation.exhaustive).toBe(false);
    for (const move of evaluation.moves.filter((m) => !m.exhaustive)) {
      expect(move.exactMaxPoints).toBeNull();
      expect(move.provablyCannotGoOut).toBeNull();
    }
    const claims = buildClaims(evaluation);
    for (const move of evaluation.moves.filter((m) => !m.exhaustive)) {
      expect(claimIds(forMove(claims, move.key))).not.toContain('C8');
      expect(claimIds(forMove(claims, move.key))).not.toContain('C11');
    }
  });

  it('go-out claims state a mechanical possibility and never a bonus value; the last tile rule is stated (C10, C12)', () => {
    const { state, viewerId } = build([[t(2, 4), 'left']], [t(1, 4)], 0);
    const evaluation = evaluateOwnTurn(state, viewerId);
    const claims = buildClaims(evaluation);
    expect(claimIds(claims)).toEqual(expect.arrayContaining(['C10', 'C12']));
    for (const claim of claims.filter((c) => c.id === 'C10' || c.id === 'C7')) {
      expect(claim.excludesGoOutBonus).toBe(true);
    }
    for (const claim of claims.filter((c) => c.id === 'C7' || c.id === 'C8')) expect(claim.text).toContain('not counting any go-out bonus');
    const out = evaluation.moves[0].goOutWitness!;
    expect(out.points).toBe(evaluation.moves[0].firstPlay.points); // play points only, the bonus is separate
  });

  it('every emitted claim id is in the approved grammar and no claim text uses a banned phrase', () => {
    for (const id of IDS) {
      const { state, viewerId } = certified(id);
      for (const claim of buildClaims(evaluateOwnTurn(state, viewerId))) {
        expect(APPROVED_CLAIM_IDS).toContain(claim.id);
        expect(claim.text, claim.text).not.toMatch(BANNED_CLAIM_PHRASES);
        expect(claim.exact).toBe(true);
      }
    }
  });

  it('the evaluator does not mutate the state it is given', () => {
    const { state, viewerId } = certified('s23i6');
    const before = JSON.stringify(state);
    evaluateOwnTurn(state, viewerId);
    expect(JSON.stringify(state)).toBe(before);
  });
});



const text = (claims: Claim[], id: string, key: string) => claims.find((c) => c.id === id && c.subject === key)?.text;

describe('F7: play points are separate from the go-out bonus, and a go-out never "earns another action"', () => {
  it('a scoring play that is the last tile and goes out: no C3, no C4, and the points claims say they exclude the bonus', () => {
    const { state, viewerId } = build([[t(2, 4), 'left']], [t(3, 4)], 0);
    const evaluation = evaluateOwnTurn(state, viewerId);
    const claims = buildClaims(evaluation);
    expect(claimIds(forMove(claims, '3-4@right'))).toEqual(expect.arrayContaining(['C10', 'C12']));
    expect(claimIds(forMove(claims, '3-4@right'))).not.toContain('C3');
    expect(claimIds(forMove(claims, '3-4@right'))).not.toContain('C4');
    expect(evaluation.moves[0].firstPlayEndsHand).toBe(true);
    for (const id of ['C7', 'C8']) expect(text(claims, id, '3-4@right')).toContain('not counting any go-out bonus');
  });

  it('a double that is the last tile and goes out on a locked pile: no "another action"', () => {
    const { state, viewerId } = build([[t(2, 3), 'left']], [t(3, 3)], 0);
    const claims = buildClaims(evaluateOwnTurn(state, viewerId));
    expect(claimIds(forMove(claims, '3-3@right'))).toContain('C10');
    expect(claimIds(forMove(claims, '3-3@right'))).not.toContain('C3');
  });

  it('with drawable tiles in the pile, a last scoring tile cannot go out: it earns another action (a forced draw) and C10 is absent', () => {
    const { state, viewerId } = build([[t(2, 4), 'left']], [t(3, 4)], 6);
    const evaluation = evaluateOwnTurn(state, viewerId);
    const claims = buildClaims(evaluation);
    expect(evaluation.moves[0].firstPlayEndsHand).toBe(false);
    expect(claimIds(forMove(claims, '3-4@right'))).toContain('C3');
    expect(claimIds(forMove(claims, '3-4@right'))).toContain('C5');
    expect(claimIds(forMove(claims, '3-4@right'))).not.toContain('C10');
    expect(text(claims, 'C3', '3-4@right')).toContain('a play if you have one, otherwise a forced draw or pass');
  });

  it('a non-scoring last tile that goes out is described by neither C3 nor C4, but by C10 and C12', () => {
    const { state, viewerId } = build([[t(2, 4), 'left']], [t(1, 4)], 0);
    const claims = buildClaims(evaluateOwnTurn(state, viewerId));
    expect(claimIds(forMove(claims, '1-4@right'))).toEqual(expect.arrayContaining(['C10', 'C12']));
    expect(claimIds(forMove(claims, '1-4@right'))).not.toContain('C3');
    expect(claimIds(forMove(claims, '1-4@right'))).not.toContain('C4');
  });

  it('ordinary scoring and double continuations still say they earn another action', () => {
    const { state, viewerId } = build([[t(2, 4), 'left']], [t(3, 4), t(2, 6), t(5, 5)], 6);
    const claims = buildClaims(evaluateOwnTurn(state, viewerId));
    expect(text(claims, 'C3', '3-4@right')).toContain('scores, so it earns you another action');
    const doubleCase = build([[t(2, 3), 'left']], [t(3, 3), t(5, 5)], 6);
    expect(text(buildClaims(evaluateOwnTurn(doubleCase.state, doubleCase.viewerId)), 'C3', '3-3@right')).toContain('is a double, so it earns you another action');
  });

  it('C9 is withheld when the capped move could go out, because its total score would include a bonus the comparison cannot see', () => {
    const { state, viewerId } = build([[t(2, 4), 'left']], [t(3, 4), t(2, 6)], 0);
    const evaluation = evaluateOwnTurn(state, viewerId);
    expect(evaluation.moves.every((m) => m.goOutWitness)).toBe(true);
    expect(buildClaims(evaluation).filter((c) => c.id === 'C9')).toEqual([]);
  });

  it('where C9 is emitted it says both sides are play points without any go-out bonus', () => {
    const { state, viewerId } = build([[t(2, 4), 'left']], [t(3, 4), t(2, 6), t(5, 5)], 0);
    const c9 = buildClaims(evaluateOwnTurn(state, viewerId)).filter((c) => c.id === 'C9');
    expect(c9.length).toBeGreaterThan(0);
    for (const claim of c9) expect(claim.text).toContain('neither counts any go-out bonus');
  });

  it('an unknown bonus is never rendered as a number or as zero', () => {
    for (const id of IDS) {
      const { state, viewerId } = certified(id);
      for (const claim of buildClaims(evaluateOwnTurn(state, viewerId))) {
        expect(claim.text, claim.text).not.toMatch(/go-out bonus (of |is |= )?\d/i);
        expect(claim.text, claim.text).not.toMatch(/bonus (of )?(zero|none)/i);
      }
    }
  });
});

describe('F8: C7 never rests on an empty witness, and truncation stays conservative', () => {
  const positions = () => [
    build([[t(2, 4), 'left']], [t(3, 4), t(2, 6), t(5, 5)], 0),
    build([[t(2, 4), 'left']], [t(3, 4), t(2, 6)], 0),
    build([[t(2, 3), 'left']], [t(3, 3), t(1, 3), t(2, 6)], 5),
    ...['s667i12', 's23i6', 's230i6'].map((id) => certified(id)),
  ];
  it.each([0, 1, 2, 3, 4, 5, 8, 13])('maxNodes=%i: every C7 has a real witness, and C8/C11 only appear for exhaustively searched moves', (maxNodes) => {
    for (const { state, viewerId } of positions()) {
      const evaluation = evaluateOwnTurn(state, viewerId, { maxNodes });
      const claims = buildClaims(evaluation);
      for (const move of evaluation.moves) {
        if (move.bestWitness) expect(move.bestWitness.plays.length).toBeGreaterThanOrEqual(1);
        const mine = claims.filter((c) => c.subject === move.key);
        const c7 = mine.find((c) => c.id === 'C7');
        if (c7) {
          expect(move.bestWitness).not.toBeNull();
          expect(c7.text).toMatch(/: \S.* \(\d+\)\.$/); // "<tile> (<points>)" at least once, never ": ."
        } else {
          expect(move.bestWitness === null || move.bestWitness.plays.length === 0).toBe(true);
        }
        if (!move.exhaustive) {
          expect(mine.map((c) => c.id)).not.toContain('C8');
          expect(mine.map((c) => c.id)).not.toContain('C11');
        }
      }
      if (maxNodes === 0) expect(claims.filter((c) => c.id === 'C7')).toEqual([]);
    }
  });
  it('a smaller budget never claims more than the full search proves', () => {
    for (const { state, viewerId } of positions()) {
      const full = evaluateOwnTurn(state, viewerId);
      for (const maxNodes of [1, 2, 3, 5, 8]) {
        const small = evaluateOwnTurn(state, viewerId, { maxNodes });
        for (const move of small.moves) {
          const reference = full.moves.find((m) => m.key === move.key)!;
          if (move.bestWitness) expect(move.bestWitness.points).toBeLessThanOrEqual(reference.bestWitness!.points);
          if (move.exactMaxPoints !== null) expect(move.exactMaxPoints).toBe(reference.exactMaxPoints);
          if (move.goOutWitness) expect(reference.goOutWitness).not.toBeNull();
        }
      }
    }
  });
});

describe('F11: player-facing language', () => {
  it('names ends in plain words and never prints an internal position id', () => {
    for (const id of IDS) {
      const { state, viewerId } = certified(id);
      for (const claim of buildClaims(evaluateOwnTurn(state, viewerId))) {
        expect(claim.text, claim.text).not.toMatch(/branch-\d+-\d+/);
        expect(claim.text, claim.text).not.toMatch(/@/);
        expect(claim.text, claim.text).not.toMatch(/\bpile (is )?empty\b/i);
      }
    }
  });
  it('left, right and branch ends have readable names', () => {
    const { state, viewerId } = certified('s23i6');
    const evaluation = evaluateOwnTurn(state, viewerId);
    const names = new Set(evaluation.moves.map((m) => m.endName));
    for (const name of names) expect(name).toMatch(/^(left end|right end|(first|second|third|fourth) branch off the \d-\d double)$/);
    expect(describeEnd(null, 'left')).toBe('left end');
    expect(describeEnd(null, 'right')).toBe('right end');
    expect(describeEnd(state.board, 'branch-0-1')).toBe('second branch off the ' + state.board!.hubDoubles[0].hubValue + '-' + state.board!.hubDoubles[0].hubValue + ' double');
  });
  it('a locked-pile go-out says the locked tiles remain, never that the pile is empty', () => {
    const { state, viewerId } = build([[t(2, 4), 'left']], [t(3, 4)], 0);
    const claims = buildClaims(evaluateOwnTurn(state, viewerId));
    expect(text(claims, 'C12', '3-4@right')).toContain('only the 2 locked tiles remain in the pile');
  });
  it('the fitting-tile claim says what the unseen tiles are, in terms the match screen uses', () => {
    const { state, viewerId } = certified('s667i12');
    const c14 = buildClaims(evaluateOwnTurn(state, viewerId)).find((c) => c.id === 'C14' && c.subject === '0-1@left')!;
    expect(c14.text).toBe("1 of the 15 tiles you can't see would fit an open end after 0-1. They include your opponent's tiles, the draw pile and the 2 locked tiles; your opponent holds between 0 and 1 of the fitting ones.");
  });
});
