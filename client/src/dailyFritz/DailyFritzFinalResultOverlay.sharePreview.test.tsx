// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DailyFritzFinalResultOverlay } from './DailyFritzFinalResultOverlay';
import { buildShareText } from './shareCard';
import type { DailyFritzSetOverlayViewModel } from './setOverlayViewModel';

const overlay = {
  headline: 'Set won', subheadline: 'x', setScoreValue: '2–0', marginValue: '+80', marginTone: 'win',
  resultValue: 'Victory', rankValue: null, shareDate: 'December 22, 2026', shareRunDate: '2026-12-22',
  games: [], shareRating: 2230, shareStreak: 7, primaryLabel: 'Done', onPrimary: () => {},
} as unknown as DailyFritzSetOverlayViewModel;

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('Daily Fritz Share Result preview', () => {
  it('flag on: Share opens the preview with the shared string and shares only on confirm', async () => {
    vi.stubEnv('VITE_DAILY_FRITZ_SHARE_CARD', 'a');
    const onShare = vi.fn();
    render(<DailyFritzFinalResultOverlay overlay={overlay} shareDone={false} onShare={onShare} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share Result' }));
    expect(onShare).not.toHaveBeenCalled();
    const shown = (await screen.findByTestId('share-preview-text')).textContent;
    expect(shown).toBe(buildShareText(overlay));
    expect(shown).not.toMatch(/streak|🟩|🟥/);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(onShare).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Share Result' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Share' }));
    expect(onShare).toHaveBeenCalledTimes(1);
    // The parent shares exactly the previewed text (it receives it), not a second derivation.
    expect(onShare).toHaveBeenCalledWith({ text: shown });
    expect(screen.queryByTestId('share-preview-text')).toBeNull();
  });

  it('flag off: Share shares at once, no preview', () => {
    const onShare = vi.fn();
    render(<DailyFritzFinalResultOverlay overlay={overlay} shareDone={false} onShare={onShare} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share Result' }));
    expect(onShare).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('share-preview-text')).toBeNull();
  });
});
