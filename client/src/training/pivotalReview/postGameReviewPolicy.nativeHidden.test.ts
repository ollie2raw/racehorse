import { afterEach, describe, expect, it, vi } from 'vitest';

const hides = vi.fn();
vi.mock('../../config/reviewSurface', () => ({ hidesReviewSurfaces: () => hides() }));

const { isPostGameReviewAudience } = await import('./postGameReviewPolicy');

describe('post-game review audience on a build that hides review surfaces', () => {
  afterEach(() => hides.mockReset());

  it('is nobody, even a signed-in account', () => {
    hides.mockReturnValue(true);
    expect(isPostGameReviewAudience('player@example.com')).toBe(false);
    expect(isPostGameReviewAudience(null)).toBe(false);
  });

  it('is every signed-in account when review is shown (web, or a build with the flag on)', () => {
    hides.mockReturnValue(false);
    expect(isPostGameReviewAudience('player@example.com')).toBe(true);
    expect(isPostGameReviewAudience(null)).toBe(import.meta.env.DEV);
  });
});
