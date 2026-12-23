import { describe, expect, it } from 'vitest';
import { computeGoOutBonusPoints, DEFAULT_CONFIG } from '@racehorse/game-core';
import { HOW_TO_PLAY_MODULES } from './howToPlayModules';
import { GUIDED_LESSON_COACHING_BY_VISIBLE_STEP } from '../guidedLessonNotes';

/**
 * The engine scores a go-out bonus as Math.round(pips / 5), per opponent hand. These tests pin the player-facing
 * words to that rule: say "divide by five" and "round", never "score the total pips", and keep the worked examples
 * equal to what the engine really awards.
 */
const bonusFor = (pips: number): number => computeGoOutBonusPoints([{ low: 0, high: pips }], DEFAULT_CONFIG);

describe('go-out scoring copy', () => {
  const scoring = HOW_TO_PLAY_MODULES.find((m) => m.id === 'scoring-open-count');
  const note = scoring?.runNote ?? '';

  it('How to Play scoring step says divide by five and round, not "score the total pips"', () => {
    expect(note).toMatch(/divide[^.]*by five/i);
    expect(note).toMatch(/round/i);
    expect(note).not.toMatch(/score the total pips/i);
  });

  it('How to Play worked example matches the engine (22 pips = 4 points, 23 pips = 5)', () => {
    expect(note).toContain('22 pips is 4 points');
    expect(note).toContain('23 pips is 5');
    expect(bonusFor(22)).toBe(4);
    expect(bonusFor(23)).toBe(5);
  });

  it('guided coaching example matches the engine and mentions rounding (15 pips = 3 points)', () => {
    const step = GUIDED_LESSON_COACHING_BY_VISIBLE_STEP.find((n) => n.includes('Going out is valuable'));
    expect(step).toBeDefined();
    expect(step).toMatch(/divide by 5/);
    expect(step).toMatch(/round/i);
    expect(step).not.toMatch(/just like normal scoring/i);
    expect(bonusFor(15)).toBe(3);
  });
});
