import { describe, expect, it } from 'vitest';
import { parseDailyFritzShareCardFlag } from '../config/dailyFritzShareCard';
import { buildShareText, buildSpoilerFreeShareText } from './shareCard';
import type { DailyFritzSetOverlayViewModel } from './setOverlayViewModel';

const base = {
  kind: 'final',
  shareDate: 'December 22, 2026',
  shareRunDate: '2026-12-22',
  resultValue: 'Victory',
  setScoreValue: '2–1',
  marginValue: '+14',
  rankShort: '3rd',
  rankValue: '3rd place',
  ranked: true,
  shareStreak: 9,
  games: [
    { gameNumber: 1, value: '60–41', tone: 'win', playerScore: 60, fritzScore: 41 },
    { gameNumber: 2, value: '35–60', tone: 'loss', playerScore: 35, fritzScore: 60 },
    { gameNumber: 3, value: '60–22', tone: 'win', playerScore: 60, fritzScore: 22 },
  ],
  tracker: [],
} as unknown as DailyFritzSetOverlayViewModel;

describe('Daily Fritz share card flag', () => {
  it('is off unless set to a, b, c or true', () => {
    expect(parseDailyFritzShareCardFlag(undefined)).toBeNull();
    expect(parseDailyFritzShareCardFlag('')).toBeNull();
    expect(parseDailyFritzShareCardFlag('false')).toBeNull();
    expect(parseDailyFritzShareCardFlag('1')).toBeNull();
    expect(parseDailyFritzShareCardFlag('a')).toBe('a');
    expect(parseDailyFritzShareCardFlag('c')).toBe('c');
    expect(parseDailyFritzShareCardFlag('true')).toBe('a');
  });

  it('with the flag off, buildShareText is exactly today\'s text (emoji grid, streak line)', () => {
    const today = buildShareText(base, null);
    expect(today).toContain('Racehorse Daily Fritz #');
    expect(today).toMatch(/🟩🟥🟩/);
    expect(today).toContain('9 day Fritz streak');
  });
});

describe('spoiler-free card', () => {
  for (const variant of ['a', 'b', 'c'] as const) {
    it(`variant ${variant}: day, result, margin and rank; nothing that spoils or invents`, () => {
      const text = buildSpoilerFreeShareText(base, variant);
      expect(text).toContain('December 22, 2026');
      expect(text).toMatch(/2–1/);
      expect(text).toContain('+14');
      expect(text).toContain('3rd');
      expect(text).toContain('playracehorse.com');
      // no per-game scores, no emoji grid, no streak, no tiles, no names
      expect(text).not.toMatch(/60–41|35–60|60–22|🟩|🟥|⬜/);
      expect(text).not.toMatch(/streak/i);
      expect(text).not.toMatch(/tile|hand|domino/i);
      expect(text.split('\n').length).toBeLessThanOrEqual(3);
    });

    it(`variant ${variant}: a loss and an unranked run leave out what is not there`, () => {
      const lossUnranked = { ...base, resultValue: 'Defeat', setScoreValue: '1–2', marginValue: '-9', ranked: false, rankShort: null, rankValue: null } as unknown as DailyFritzSetOverlayViewModel;
      const text = buildSpoilerFreeShareText(lossUnranked, variant);
      expect(text).toMatch(/1–2/);
      expect(text).toContain('-9');
      expect(text).not.toMatch(/\b(1st|2nd|3rd|\d+th)\b/);
      expect(text).not.toMatch(/\bWon\b|I beat/);
    });

    it(`variant ${variant}: missing margin and rank are omitted, never printed as a dash or "undefined"`, () => {
      const sparse = { shareDate: 'December 22, 2026', resultValue: 'Victory' } as unknown as DailyFritzSetOverlayViewModel;
      const text = buildSpoilerFreeShareText(sparse, variant);
      expect(text).not.toMatch(/undefined|null|—|NaN/);
      expect(text).toContain('playracehorse.com');
    });
  }

  it('buildShareText uses the card when a variant is given', () => {
    expect(buildShareText(base, 'b')).toBe(buildSpoilerFreeShareText(base, 'b'));
  });
});
