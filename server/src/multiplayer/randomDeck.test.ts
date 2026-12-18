import { describe, expect, it } from 'vitest';
import { randomDeck } from './randomDeck';

const key = (t: { low: number; high: number }) => `${t.low}:${t.high}`;

describe('randomDeck', () => {
  it('is a permutation of the full double-six set: 28 tiles, none lost or repeated', () => {
    const deck = randomDeck(6);
    expect(deck).toHaveLength(28);
    expect(new Set(deck.map(key)).size).toBe(28);
    for (let high = 0; high <= 6; high += 1) for (let low = 0; low <= high; low += 1) expect(deck.map(key)).toContain(`${low}:${high}`);
  });

  it('is actually shuffled: two deals differ (chance of a repeat is 1 in 28!)', () => {
    expect(randomDeck(6).map(key).join(',')).not.toBe(randomDeck(6).map(key).join(','));
  });

  it('follows the set size for other pip counts', () => {
    expect(randomDeck(9)).toHaveLength(55);
  });
});
