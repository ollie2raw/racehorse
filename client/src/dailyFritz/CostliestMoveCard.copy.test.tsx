// @vitest-environment jsdom
/** Daily copy must not claim anything about Fritz's strength (see dailyFritzCopy.noStrengthClaims.test.tsx), and the card must not invent claims about the review. */
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CostliestMoveCard } from './CostliestMoveCard';

vi.mock('../components/Board', () => ({ Board: () => null }));
vi.mock('../components/DominoTile', () => ({ DominoTile: () => null }));

const DENY: RegExp[] = [/\belite\b/i, /\bmaster\b/i, /\brookie\b/i, /\bstandard (fritz|tier|level)\b/i, /\bstrongest\b/i, /\bbrutal\b/i, /\bweaker\b/i, /\beasier\b/i, /\bharder\b/i, /\bstronger\b/i, /\bexpert\b/i, /\bfritz\b/i, /\btier\b/i, /\bblunder\b/i, /\bturning point\b/i, /\bwin(ning)? probability\b/i, /%/];

describe('costliest move card copy', () => {
  it('has no strength claim, no tier talk, no blunder label, no percentage and no turning-point promise', () => {
    const { container } = render(<CostliestMoveCard model={{ moveNumber: 3, handNumber: 2, moveInHand: 4, costPoints: 12, played: { kind: 'play', tile: { low: 1, high: 2 }, position: 'left' }, better: { kind: 'play', tile: { low: 3, high: 4 }, position: 'right' }, board: null as never }} />);
    const text = container.textContent ?? '';
    expect(text.length).toBeGreaterThan(20);
    for (const re of DENY) expect(text, String(re)).not.toMatch(re);
    expect(text).toContain('estimate');
  });
});
