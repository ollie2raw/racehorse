// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const isNativePlatform = vi.fn(() => false);
const nativeShare = vi.fn();
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => isNativePlatform() },
  registerPlugin: () => ({ share: (...a: unknown[]) => nativeShare(...a) }),
}));

import { SharePreviewModal } from './SharePreviewModal';
import { useShareFeedback, shareButtonLabel } from '../lib/shareOrCopy';
import * as shareLib from '../lib/shareOrCopy';
import { useSharePreview } from '../lib/useSharePreview';
import { buildSpoilerFreeShareText } from '../dailyFritz/shareCard';
import type { DailyFritzSetOverlayViewModel } from '../dailyFritz/setOverlayViewModel';
import { buildRushShareText } from '../puzzleRush/rushShareCard';
import { parseSharePreviewFlag } from '../config/sharePreview';

const CARD = 'Racehorse Daily Fritz · Dec 22\nWon the set 2–1\nracehorse.example';

function Harness({ text, enabled }: { text: string; enabled: boolean }) {
  const { status, share } = useShareFeedback();
  const preview = useSharePreview({ enabled, share });
  return (
    <div>
      <button type="button" onClick={() => preview.request({ text, title: 'T' })}>Open</button>
      <span data-testid="label">{shareButtonLabel(status, 'idle')}</span>
      {preview.element}
    </div>
  );
}

function setNav(patch: Record<string, unknown>) {
  for (const [k, v] of Object.entries(patch)) {
    Object.defineProperty(navigator, k, { value: v, configurable: true, writable: true });
  }
}

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  isNativePlatform.mockReturnValue(false);
  setNav({ clipboard: undefined, share: undefined });
});

describe('share preview', () => {
  it('flag parser: only true / 1', () => {
    expect(parseSharePreviewFlag('true')).toBe(true);
    expect(parseSharePreviewFlag('1')).toBe(true);
    expect(parseSharePreviewFlag(undefined)).toBe(false);
    expect(parseSharePreviewFlag('yes')).toBe(false);
  });

  it('opens with the exact text and shares nothing until Share', () => {
    const spy = vi.spyOn(shareLib, 'shareOrCopy');
    render(<Harness text={CARD} enabled />);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByText('Open'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByTestId('share-preview-text').textContent).toBe(CARD);
    expect(spy).not.toHaveBeenCalled();
  });

  it('Share calls the share path once with that exact text and closes', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav({ clipboard: { writeText } });
    render(<Harness text={CARD} enabled />);
    fireEvent.click(screen.getByText('Open'));
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await waitFor(() => expect(screen.getByTestId('label').textContent).toBe('Copied'));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(CARD);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Cancel and Escape share nothing', () => {
    const writeText = vi.fn();
    setNav({ clipboard: { writeText } });
    render(<Harness text={CARD} enabled />);
    fireEvent.click(screen.getByText('Open'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByText('Open'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.getByTestId('label').textContent).toBe('idle');
  });

  it('native sheet cancel: preview closes, no copy, no toast', async () => {
    vi.stubEnv('VITE_NATIVE_SHARE_SHEET', 'true');
    isNativePlatform.mockReturnValue(true);
    nativeShare.mockRejectedValue(new Error('Share canceled'));
    const writeText = vi.fn();
    setNav({ clipboard: { writeText } });
    render(<Harness text={CARD} enabled />);
    fireEvent.click(screen.getByText('Open'));
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await waitFor(() => expect(nativeShare).toHaveBeenCalledWith({ text: CARD }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.getByTestId('label').textContent).toBe('idle');
  });

  it('failed copy shows the failure state', async () => {
    setNav({ clipboard: { writeText: vi.fn().mockRejectedValue(new Error('no')) } });
    render(<Harness text={CARD} enabled />);
    fireEvent.click(screen.getByText('Open'));
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await waitFor(() => expect(screen.getByTestId('label').textContent).toBe('Couldn’t copy'));
  });

  it('flag off: no preview, shares at once', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav({ clipboard: { writeText } });
    render(<Harness text={CARD} enabled={false} />);
    fireEvent.click(screen.getByText('Open'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(CARD));
  });

  it('focus starts on Share, Tab wraps inside the dialog, focus returns on close', () => {
    render(<Harness text={CARD} enabled />);
    const opener = screen.getByText('Open');
    opener.focus();
    fireEvent.click(opener);
    const share = screen.getByRole('button', { name: 'Share' });
    expect(document.activeElement).toBe(share);
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.activeElement).toBe(opener);
  });

  it('modal renders text prop verbatim', () => {
    render(<SharePreviewModal open text={CARD} onShare={() => {}} onCancel={() => {}} />);
    expect(screen.getByTestId('share-preview-text').textContent).toBe(CARD);
  });
});

describe('Daily Fritz preview string', () => {
  const vm = {
    kind: 'final', shareDate: 'December 22, 2026', shareRunDate: '2026-12-22', resultValue: 'Victory',
    setScoreValue: '2–1', marginValue: '+14', rankShort: '3rd', ranked: true, shareStreak: 9,
    games: [
      { gameNumber: 1, value: '60–41', tone: 'win', playerScore: 60, fritzScore: 41 },
      { gameNumber: 2, value: '35–60', tone: 'loss', playerScore: 35, fritzScore: 60 },
    ],
    tracker: [], playerName: 'SecretUser',
  } as unknown as DailyFritzSetOverlayViewModel;

  it('preview equals shared string and has no tiles, per-game scores, username or streak', async () => {
    const text = buildSpoilerFreeShareText(vm, 'a');
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav({ clipboard: { writeText } });
    render(<Harness text={text} enabled />);
    fireEvent.click(screen.getByText('Open'));
    const shown = screen.getByTestId('share-preview-text').textContent ?? '';
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0][0]).toBe(shown);
    for (const leak of ['🟩', '🟥', '⬜', '60–41', '35–60', 'SecretUser', 'streak', '9 day']) {
      expect(shown).not.toContain(leak);
    }
  });
});

describe('Puzzle Rush preview string', () => {
  it('is only the number, the grid, solved count and the site, shown and shared identically', async () => {
    const text = buildRushShareText({ solved: 9, runDate: '2026-12-22' });
    expect(text.split('\n')).toHaveLength(5);
    expect(text).toContain('9 solved');
    expect((text.match(/🟩/g) ?? []).length).toBe(9);
    expect((text.match(/🟥/g) ?? []).length).toBe(6);
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav({ clipboard: { writeText } });
    render(<Harness text={text} enabled />);
    fireEvent.click(screen.getByText('Open'));
    expect(screen.getByTestId('share-preview-text').textContent).toBe(text);
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(text));
  });
});
