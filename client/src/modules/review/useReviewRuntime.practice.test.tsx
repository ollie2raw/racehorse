// @vitest-environment jsdom
/**
 * The unrated Quick Match practice game "counts nowhere". useReviewRuntime reads the signed-in account from useAuth ITSELF (the bot screen's userId prop is
 * null for a practice game), so it must be told: no game record saved to the account's archive, no review capture, no durable review persistence, no
 * post-game review. Control: the same hook for a normal signed-in game saves and persists.
 */
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UnratedPracticeContext } from '../../bot/unratedPracticeContext';

const saved = vi.hoisted(() => ({ record: [] as Array<Record<string, unknown>>, review: [] as Array<Record<string, unknown>> }));
vi.mock('../../auth/useAuth.ts', () => ({
  useAuth: () => ({ user: { id: 'user-1', email: 'player@example.com' }, accessToken: 'token-abc', loading: false }),
}));
vi.mock('./useGameRecordSave.ts', () => ({ useGameRecordSave: (a: Record<string, unknown>) => { saved.record.push(a); } }));
vi.mock('./usePostGamePivotalReview.ts', () => ({
  usePostGamePivotalReview: (a: Record<string, unknown>) => { saved.review.push(a); return { postGameAnalysis: null, postGameReviewDismissed: false, pivotalReviewOpen: false, pivotalReviewSummary: null }; },
}));
vi.mock('../../training/pivotalReview/postGameReviewPolicy.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../training/pivotalReview/postGameReviewPolicy.ts')>()),
  isPostGameReviewAudience: () => true,
}));

const { useReviewRuntime } = await import('./useReviewRuntime.ts');

const args = () => ({
  props: { fritzTier: 'master', winningScore: 60 },
  bootstrap: { match: { gameOver: true }, showPostGameOverlays: true, isPlayVsFritzGameOver: true, isGhostMode: false, isDailyFritzMode: false, isJourneyTrial: false, mode: 'bot' },
  guidedBoot: { isGuidedMode: false, isAuthoringMode: false, isAuthoringV2Mode: false, isGuidedV2Mode: false },
  moveLog: [],
  localMatchId: 'local-1',
}) as unknown as Parameters<typeof useReviewRuntime>[0];

const wrap = (practice: boolean) => {
  function Wrapper({ children }: { children: ReactNode }) {
    return <UnratedPracticeContext.Provider value={practice}>{children}</UnratedPracticeContext.Provider>;
  }
  return Wrapper;
};

describe('useReviewRuntime: what a finished Play vs Fritz game saves for the signed-in account', () => {
  beforeEach(() => { saved.record.length = 0; saved.review.length = 0; });

  it('control: a normal game saves the game record, captures for review and may persist it', () => {
    const { result } = renderHook(() => useReviewRuntime(args()), { wrapper: wrap(false) });
    expect(saved.record.at(-1)).toMatchObject({ enabled: true });
    expect(saved.review.at(-1)).toMatchObject({ reviewCaptureEnabled: true, accessToken: 'token-abc' });
    expect(result.current.reviewCaptureEnabled).toBe(true);
  });

  it('the practice game saves no game record, captures nothing, persists nothing and offers no review', () => {
    const { result } = renderHook(() => useReviewRuntime(args()), { wrapper: wrap(true) });
    expect(saved.record.at(-1)).toMatchObject({ enabled: false });
    expect(saved.review.at(-1)).toMatchObject({ reviewCaptureEnabled: false, reviewPersistenceEnabled: false, accessToken: null, botPostGameReviewEligible: false });
    expect(result.current.reviewCaptureEnabled).toBe(false);
    expect(result.current.botPostGameReviewEligible).toBe(false);
  });
});
