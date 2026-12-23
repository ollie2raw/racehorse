// @vitest-environment jsdom
/**
 * Pins the ABSENCE of strength claims on Daily Fritz surfaces.
 *
 * Daily Fritz plays one fixed policy for every tier (docs/fritz-fairness-tiers-audit-2026-12.md), so no Daily copy may
 * say or imply that Fritz is Elite, Master, Standard or Rookie strength, stronger, weaker, easier, softer or brutal.
 * Warm-up copy states the stakes (streak counts, board does not, a game 1 skunk does not end the set), never a weaker opponent.
 *
 * Scope is the Daily copy modules only (the scan list below), so the tier names Play vs Fritz, Journey and tournaments
 * legitimately use are untouched. CSS token names such as `tier-elite` are styling, not copy, and are removed before scanning.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SUPPORT_PAGE } from '../legal/legalContent.mjs';
import { WELCOME_COPY } from '../home/components/HomeFirstGameCard';
import { FRITZ_TIERS } from '../modules/fritz/fritzConfig';
import { DailyFritzHubView } from './DailyFritzHubView';
import { buildDailyFritzHubViewModel } from './dailyFritzHubViewModel';
import type { DailyFritzTodayResponse } from './api';

vi.mock('../components', () => ({ GlobalNav: () => null, BoneyardStackIcon: () => null }));
afterEach(cleanup);

/** Strength claims. "standard" is only a claim next to Fritz or a tier word, so "standard" in other phrases stays legal. */
const DENYLIST: RegExp[] = [
  /\belite\b/i,
  /\bmaster\b/i,
  /\brookie\b/i,
  /\bstandard (fritz|tier|level|difficulty)\b/i,
  /\b(fritz|tier|level|difficulty) standard\b/i,
  /\bstrongest\b/i,
  /\bbrutal\b/i,
  /\bweaker\b/i,
  /\beasier\b/i,
  /\bsofter\b/i,
  /\bharder\b/i,
  /\bstronger\b/i,
  /\btougher\b/i,
  /\bcasual (opponent|tier)\b/i,
  /\bstrong (play|opponent)\b/i,
  /\bsame fritz\b/i,
  /\bbeginner\b/i,
  /\bexpert\b/i,
];

function claims(text: string): string[] {
  const cleaned = text.replace(/-{0,2}tier-[a-z]+/g, '');
  return DENYLIST.filter((re) => re.test(cleaned)).map(String);
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => line.replace(/(^|\s)\/\/.*$/, '$1'))
    .join('\n');
}

// Raw source text of every Daily module (tests excluded below) plus the two other Daily surfaces.
const rawSources = import.meta.glob(
  ['./*.{ts,tsx}', '../bot/BotDailyFritzSetOverlay.tsx', '../config/dailyFritzShareCard.ts', '../guestFunnel/guestFunnelCopy.ts'],
  { query: '?raw', import: 'default', eager: true },
) as Record<string, string>;
const dailySources = Object.keys(rawSources).filter((f) => !/\.(test|behaviorTests)\./.test(f)).sort();

describe('Daily Fritz copy: no strength claims', () => {
  it('the denylist catches what it must and spares ordinary uses', () => {
    expect(claims('Best of 3 vs Elite Fritz')).not.toEqual([]);
    expect(claims('Master · Expert')).not.toEqual([]);
    expect(claims('Warm-ups on Standard Fritz')).not.toEqual([]);
    expect(claims('Want a softer matchup?')).not.toEqual([]);
    expect(claims('a standard deal, the master copy of the rules')).toEqual(['/\\bmaster\\b/i']);
    expect(claims('standard rules apply')).toEqual([]);
    expect(claims('var(--tier-elite) tier-standard')).toEqual([]);
  });

  it('finds the Daily source modules it scans', () => {
    expect(dailySources.length).toBeGreaterThan(20);
    expect(dailySources.some((f) => f.endsWith('dailyFritzHubViewModel.ts'))).toBe(true);
    expect(dailySources.some((f) => f.endsWith('BotDailyFritzSetOverlay.tsx'))).toBe(true);
    expect(dailySources.some((f) => f.includes('.test.'))).toBe(false);
  });

  it.each(dailySources.map((f) => [f]))('%s has no strength claim', (file) => {
    const lines = stripComments(rawSources[file]).split('\n');
    const hits = lines.flatMap((line, i) => claims(line).map((c) => `${i + 1}: ${line.trim()} (${c})`));
    expect(hits).toEqual([]);
  });

  it('the home welcome card Daily line and the About FAQ Daily answer state stakes, not strength', () => {
    expect(claims(WELCOME_COPY.daily.join(' '))).toEqual([]);
    const faq = SUPPORT_PAGE.sections.find((s) => s.id === 'about-daily-fritz')!.blocks.flat().join(' ');
    expect(faq).toMatch(/warm-ups/i);
    expect(claims(faq)).toEqual([]);
    expect(faq).toMatch(/skunk/i);
  });

  it('no tier description claims to be the Daily strength', () => {
    for (const tier of Object.values(FRITZ_TIERS)) {
      expect(`${tier.description} ${tier.subdescription ?? ''}`).not.toMatch(/daily/i);
    }
  });

  const today = (patch: Partial<DailyFritzTodayResponse>): DailyFritzTodayResponse => ({
    ok: true, run_date: '2026-07-05', fritz_tier: 'elite', deal_size: 7, winning_score: 60, attempt_status: 'none',
    next_action: 'play_hand', current_game_number: null, streak: 3, result: null, set_result: null, rank: null,
    leaderboard_preview: [], ...patch,
  });
  it.each([
    ['guest', null, false],
    ['signed in, day tier elite', today({}), true],
    ['signed in, day tier master', today({ fritz_tier: 'master' }), true],
    ['signed in, day tier rookie', today({ fritz_tier: 'rookie' }), true],
    ['signed in, warm-up', today({ fritz_tier: 'standard', newcomer_ramp: true }), true],
  ] as const)('rendered hub (%s) shows no strength claim', (_name, t, signedIn) => {
    const { container } = render(
      <DailyFritzHubView
        hub={buildDailyFritzHubViewModel(t, null, 0, false, signedIn)}
        heroSrc={null}
        hubError={null}
        startActionPending={false}
        onBack={vi.fn()}
        onOpenAuth={vi.fn()}
        onSetAction={vi.fn()}
        onOpenLeaderboard={vi.fn()}
        onNavigate={vi.fn()}
      />,
    );
    expect(claims(container.innerHTML.replace(/<[^>]*>/g, ' '))).toEqual([]);
  });
});
