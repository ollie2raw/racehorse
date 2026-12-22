// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PlayerCompetitiveSummary } from '../identity/components/PlayerCompetitiveSummary';
import { applyPersonalInsights, createEmptyPlayerIdentityModel } from '../identity/playerIdentityNormalization';
import type { PersonalStatsInsights } from '../stats/statsTypes';
import { PROVISIONAL_NOTE, formatRating, resolveDisplayRating } from './displayRating';

describe('resolveDisplayRating', () => {
  it('shows the 800 default for an untouched legacy 1500 account with zero rated games', () => {
    expect(resolveDisplayRating({ rating: 1500, peak: 1500, games: 0, provisional: true })).toMatchObject({
      rating: 800,
      peak: 800,
      provisional: true,
    });
    expect(resolveDisplayRating({ rating: 1500, peak: null, games: 0, provisional: null }).rating).toBe(800);
  });

  it('never rewrites a rating that was earned', () => {
    expect(resolveDisplayRating({ rating: 1500, peak: 1500, games: 4, provisional: true }).rating).toBe(1500);
    expect(resolveDisplayRating({ rating: 1500, peak: 1620, games: 0, provisional: false }).rating).toBe(1500);
    expect(resolveDisplayRating({ rating: 1234.6, peak: 1300, games: 12, provisional: false })).toMatchObject({
      rating: 1234.6,
      peak: 1300,
      provisional: false,
    });
  });

  it('passes unknown values through and formats whole points', () => {
    expect(resolveDisplayRating({ rating: null, peak: null, games: null, provisional: null }).rating).toBeNull();
    expect(formatRating(1779.968)).toBe('1,780');
    expect(formatRating(null)).toBe('—');
  });
});

describe('one rating across surfaces', () => {
  it('the Profile summary shows the same 800 the header would, with the provisional line', () => {
    const insights = {
      base: { onlineGamesPlayed: 0, wins: 0, losses: 0 },
      rankingProfile: { glicko_rating: 1500, peak_rating: 1500, provisional: true, ranked_games_played: 0 },
      fritz: { tierRecords: {} },
      puzzle: {},
      ghost: {},
    } as unknown as PersonalStatsInsights;
    const model = applyPersonalInsights(createEmptyPlayerIdentityModel(1), insights);
    const header = formatRating(resolveDisplayRating({ rating: 1500, peak: 1500, games: 0, provisional: true }).rating);
    render(<PlayerCompetitiveSummary competitive={model.competitive} />);
    expect(header).toBe('800');
    expect(model.competitive.rating).toBe(800);
    expect(model.competitive.peakRating).toBe(800);
    expect(screen.queryByText('1,500')).toBeNull();
    expect(screen.getByText(PROVISIONAL_NOTE)).toBeTruthy();
  });
});
