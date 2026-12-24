/**
 * Property: what a client is sent is built from an allowlist of public fields per recipient role, so a field added to the server's state
 * later (a seed, a deck order, a debug note) cannot reach a client by default. Every role's serialised payload is scanned recursively.
 */
import { describe, expect, it } from 'vitest';
import { createInitialState, generateFullSet, startNewHand } from '../game/engine';
import type { GameState, Tile } from '../game/types';
import { maskPregameDrawForRecipient, initMultiplayerPregameDraw } from './preGameDraw';
import { getHandCounts, maskStateForRecipient } from './roomSession';

const FORBIDDEN_KEYS = ['seed', 'dealSeed', 'deck', 'deckOrder', 'rngState', 'secret', 'token', 'hiddenHands', 'internalNote'];

function dealt(): GameState {
  const initial = createInitialState(['playerA', 'playerB']);
  return startNewHand(initial, generateFullSet(initial.config.maxPips));
}

/** The same state with extra server-only fields attached at the top level and inside nested objects and arrays. */
function poisoned(state: GameState): GameState {
  const extra = {
    seed: 'S3CR3T-SEED',
    deck: [{ low: 6, high: 6 }],
    nested: { deckOrder: [1, 2, 3], inner: [{ rngState: 42 }] },
  };
  const players = Object.fromEntries(
    state.playerIds.map((pid) => [pid, { ...state.players[pid], internalNote: `note-${pid}`, token: `t-${pid}` }]),
  );
  return { ...state, ...extra, players, config: { ...state.config, secret: 'cfg-secret' } } as unknown as GameState;
}

function walk(value: unknown, visit: (key: string | null, v: unknown, path: string) => void, path = '$', key: string | null = null): void {
  visit(key, value, path);
  if (Array.isArray(value)) value.forEach((v, i) => walk(v, visit, `${path}[${i}]`, null));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) walk(v, visit, `${path}.${k}`, k);
  }
}

const tileKey = (t: Tile) => `${t.low}:${t.high}`;
function allTiles(payload: unknown): string[] {
  const out: string[] = [];
  walk(payload, (_k, v) => {
    if (v && typeof v === 'object' && !Array.isArray(v) && typeof (v as Tile).low === 'number' && typeof (v as Tile).high === 'number') out.push(tileKey(v as Tile));
  });
  return out;
}

function payloadFor(state: GameState, role: string | null) {
  return { state: { ...maskStateForRecipient(state, role), handCounts: getHandCounts(state) } };
}

describe('state payloads are allowlisted per recipient role', () => {
  const roles: Array<[string, string | null]> = [['seat A', 'playerA'], ['seat B', 'playerB'], ['spectator', null], ['unknown seat', 'stranger']];

  it.each(roles)('%s: no forbidden key appears at any depth, with poisoned server state', (_name, role) => {
    const payload = payloadFor(poisoned(dealt()), role);
    const found: string[] = [];
    walk(payload, (k, _v, path) => { if (k && FORBIDDEN_KEYS.includes(k)) found.push(path); });
    expect(found).toEqual([]);
    expect(JSON.stringify(payload)).not.toContain('S3CR3T-SEED');
    expect(JSON.stringify(payload)).not.toContain('cfg-secret');
  });

  it.each(roles)('%s: other seats hands and the stock never appear while the hand is live', (_name, role) => {
    const state = dealt();
    const payload = payloadFor(state, role);
    const visible = new Set(allTiles(payload));
    for (const pid of state.playerIds) {
      if (pid === role) continue;
      for (const tile of state.players[pid].hand) {
        // Distinct tiles: an opponent's tile must not be findable anywhere in this recipient's payload.
        expect(visible.has(tileKey(tile)), `${pid} tile ${tileKey(tile)} leaked to ${role}`).toBe(false);
      }
      expect(payload.state.players[pid].hand).toEqual([]);
      expect(payload.state.handCounts[pid]).toBe(state.players[pid].hand.length);
    }
    expect(payload.state.boneyard.every((t) => t.low === -1 && t.high === -1)).toBe(true);
    expect(payload.state.boneyard).toHaveLength(state.boneyard.length);
    expect(payload.state.deadTiles.every((t) => t.low === -1 && t.high === -1)).toBe(true);
  });

  it('a seat sees its own full hand', () => {
    const state = dealt();
    expect(payloadFor(state, 'playerA').state.players.playerA.hand).toEqual(state.players.playerA.hand);
  });

  it('the public fields the client needs are all still present', () => {
    const state = dealt();
    const masked = maskStateForRecipient(state, 'playerA');
    for (const field of ['config', 'playerIds', 'board', 'currentPlayerIndex', 'handNumber', 'handOpen', 'handOver', 'gameOver', 'winnerId', 'consecutivePasses', 'sequence'] as const) {
      expect(masked[field], field).toEqual(state[field]);
    }
    expect(Object.keys(masked.players)).toEqual([...state.playerIds]);
    expect(masked.boneyard).toHaveLength(state.boneyard.length);
    expect(masked.deadTiles).toHaveLength(state.deadTiles.length);
  });

  it('pre-game draw payloads never carry the remaining deck', () => {
    const draw = initMultiplayerPregameDraw(['playerA', 'playerB']);
    const leaky = { ...draw, remainingDeck: [{ low: 3, high: 4 }, { low: 1, high: 2 }] };
    for (const role of ['playerA', 'playerB']) {
      const masked = maskPregameDrawForRecipient(leaky, role, ['playerA', 'playerB']);
      expect(masked.remainingDeck).toBeNull();
      expect(JSON.stringify(masked)).not.toContain('"low":3,"high":4');
    }
  });
});
