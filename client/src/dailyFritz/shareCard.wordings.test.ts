import { describe, expect, it } from 'vitest';
import { buildShareText, DAILY_FRITZ_SHARE_WORDINGS, DAILY_FRITZ_SHARE_WORDING_IDS } from './shareCard';
import { SHARE_FIXTURES } from './shareCard.wordings.fixtures';

type FixtureName = keyof typeof SHARE_FIXTURES;
type Id = 'a' | 'b' | 'c';

/** Exact text per wording and fixture. Pinned so a wording change is a deliberate edit to this table. */
const GOLDEN: Record<Id, Record<FixtureName, string>> = {
  a: {
    win: 'Racehorse Daily Fritz · December 22, 2026\nWon the set 2–1 · margin +14 · 3rd today\nplayracehorse.com',
    skunk: 'Racehorse Daily Fritz · December 22, 2026\nWon the set 2–0 · margin +88 · 1st today\nplayracehorse.com',
    loss: 'Racehorse Daily Fritz · December 22, 2026\nLost the set 1–2 · margin -9 · 12th today\nplayracehorse.com',
    warmup: 'Racehorse Daily Fritz · December 22, 2026\nWon the set 2–0 · margin +30\nplayracehorse.com',
    sparse: 'Racehorse Daily Fritz · December 22, 2026\nWon the set\nplayracehorse.com',
  },
  b: {
    win: 'Daily Fritz, December 22, 2026\nWon 2–1 · margin +14 · rank 3rd\nplayracehorse.com',
    skunk: 'Daily Fritz, December 22, 2026\nWon 2–0 · margin +88 · rank 1st\nplayracehorse.com',
    loss: 'Daily Fritz, December 22, 2026\nLost 1–2 · margin -9 · rank 12th\nplayracehorse.com',
    warmup: 'Daily Fritz, December 22, 2026\nWon 2–0 · margin +30\nplayracehorse.com',
    sparse: 'Daily Fritz, December 22, 2026\nWon\nplayracehorse.com',
  },
  c: {
    win: 'I beat Fritz (2–1) on December 22, 2026: margin +14, 3rd on today’s board.\nSame set for everyone. playracehorse.com',
    skunk: 'I beat Fritz (2–0) on December 22, 2026: margin +88, 1st on today’s board.\nSame set for everyone. playracehorse.com',
    loss: 'Fritz beat me (1–2) on December 22, 2026: margin -9, 12th on today’s board.\nSame set for everyone. playracehorse.com',
    warmup: 'I beat Fritz (2–0) on December 22, 2026: margin +30.\nSame set for everyone. playracehorse.com',
    sparse: 'I beat Fritz on December 22, 2026.\nSame set for everyone. playracehorse.com',
  },
};

/** Today's text with the flag off (and what the default build still ships), byte for byte. */
const TODAY: Record<FixtureName, string> = {
  win: 'Racehorse Daily Fritz #257\n🟩🟥🟩\n+14 · 9 day Fritz streak\nplayracehorse.com',
  skunk: 'Racehorse Daily Fritz #257\n🟩🟩⬜\n+88 · 9 day Fritz streak\nplayracehorse.com',
  loss: 'Racehorse Daily Fritz #257\n🟩🟥🟥\n-9\nplayracehorse.com',
  warmup: 'Racehorse Daily Fritz #257\n🟩🟩⬜\n+30 · 9 day Fritz streak\nplayracehorse.com',
  sparse: 'Racehorse Daily Fritz #1\n⬜⬜⬜\nplayracehorse.com',
};

const FIXTURE_NAMES = Object.keys(SHARE_FIXTURES) as FixtureName[];

describe('share wording table', () => {
  it('is one table with the ids a, b, c, each with a label', () => {
    expect(DAILY_FRITZ_SHARE_WORDING_IDS).toEqual(['a', 'b', 'c']);
    for (const id of DAILY_FRITZ_SHARE_WORDING_IDS) {
      expect(DAILY_FRITZ_SHARE_WORDINGS[id].id).toBe(id);
      expect(DAILY_FRITZ_SHARE_WORDINGS[id].label.length).toBeGreaterThan(0);
    }
  });

  for (const id of ['a', 'b', 'c'] as const) {
    for (const name of FIXTURE_NAMES) {
      it(`wording ${id} / ${name}: exact text`, () => {
        expect(buildShareText(SHARE_FIXTURES[name], id)).toBe(GOLDEN[id][name]);
      });
    }
  }

  it('lengths stay short for a phone message (at most 3 lines, 150 characters)', () => {
    for (const id of ['a', 'b', 'c'] as const) {
      for (const name of FIXTURE_NAMES) {
        const text = buildShareText(SHARE_FIXTURES[name], id);
        expect(text.length, `${id}/${name}`).toBeLessThanOrEqual(150);
        expect(text.split('\n').length).toBeLessThanOrEqual(3);
      }
    }
  });
});

describe('default (flag off) is byte for byte today\'s text', () => {
  for (const name of FIXTURE_NAMES) {
    it(`${name}`, () => {
      expect(buildShareText(SHARE_FIXTURES[name], null)).toBe(TODAY[name]);
    });
  }
});

describe('spoiler safety over every wording', () => {
  for (const id of ['a', 'b', 'c'] as const) {
    for (const name of FIXTURE_NAMES) {
      it(`${id}/${name}: no tiles, per-game scores, skunk, streak, grid or strength claim`, () => {
        const text = buildShareText(SHARE_FIXTURES[name], id);
        expect(text).not.toMatch(/🟩|🟥|⬜|🦨|🔥|🏇/);
        expect(text).not.toMatch(/skunk|streak|tile|hand|domino|game ?\d|\bG[123]\b/i);
        for (const game of SHARE_FIXTURES[name].games ?? []) {
          expect(text).not.toContain(game.value);
          expect(text).not.toContain(`${game.playerScore}-${game.fritzScore}`);
        }
        // Daily plays one fixed policy: no tier or strength language.
        expect(text).not.toMatch(/tier|level|strength|stronger|weaker|easy|hard|expert|beginner|rating|elo|glicko/i);
        expect(text).not.toMatch(/undefined|null|NaN|—/);
      });
    }
  }
});
