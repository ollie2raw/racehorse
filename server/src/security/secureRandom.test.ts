import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { secureCode, secureFloat, secureInt, secureToken } from './secureRandom';

describe('secureRandom', () => {
  it('secureInt stays in range and covers every value (bias-free over a non-power-of-two range)', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 4000; i += 1) {
      const v = secureInt(5);
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(5);
      seen.add(v);
    }
    expect(seen.size).toBe(5);
  });

  it('secureInt rejects an empty or invalid range', () => {
    for (const bad of [0, -1, 1.5, Number.NaN, Infinity]) expect(() => secureInt(bad)).toThrow();
  });

  it('secureFloat is in [0, 1)', () => {
    for (let i = 0; i < 1000; i += 1) {
      const v = secureFloat();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('secureCode keeps the requested length and alphabet and never reads Math.random', () => {
    const spy = vi.spyOn(Math, 'random').mockImplementation(() => { throw new Error('Math.random used'); });
    try {
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      for (let i = 0; i < 500; i += 1) {
        const code = secureCode(alphabet, 5);
        expect(code).toHaveLength(5);
        for (const ch of code) expect(alphabet).toContain(ch);
      }
    } finally {
      spy.mockRestore();
    }
  });

  it('secureToken is url-safe hex of the requested byte length and does not repeat', () => {
    const a = secureToken(16);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(secureToken(16)).not.toBe(a);
  });
});

describe('security-relevant identifiers are not built from Math.random', () => {
  // Room, matchmaking and tournament codes and ids, and the live deal sources.
  const files = [
    'rooms.ts',
    'tournament/tournament.ts',
    'matchmaking/index.ts',
    'multiplayer/randomDeck.ts',
    'multiplayer/preGameDraw.ts',
  ];
  it.each(files)('%s does not use Math.random', (file) => {
    const src = readFileSync(resolve(__dirname, '..', file), 'utf8');
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(code).not.toMatch(/Math\.random/);
  });
});
