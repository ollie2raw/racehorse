// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

const isNativePlatform = vi.fn(() => false);
const share = vi.fn();
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => isNativePlatform() },
  registerPlugin: () => ({ share: (...a: unknown[]) => share(...a) }),
}));

import { shareOrCopy } from './shareOrCopy';

function setNav(patch: Record<string, unknown>) {
  for (const [k, v] of Object.entries(patch)) {
    Object.defineProperty(navigator, k, { value: v, configurable: true, writable: true });
  }
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  isNativePlatform.mockReturnValue(false);
  setNav({ clipboard: undefined, share: undefined });
});

describe('shareOrCopy native share sheet', () => {
  it('flag off, native platform: old path, plugin never called', async () => {
    isNativePlatform.mockReturnValue(true);
    const webShare = vi.fn().mockResolvedValue(undefined);
    setNav({ share: webShare });
    expect(await shareOrCopy({ text: 'card' })).toBe('shared');
    expect(webShare).toHaveBeenCalledWith({ text: 'card' });
    expect(share).not.toHaveBeenCalled();
  });

  it('flag on, native: plugin called once with the card text', async () => {
    vi.stubEnv('VITE_NATIVE_SHARE_SHEET', 'true');
    isNativePlatform.mockReturnValue(true);
    const webShare = vi.fn();
    setNav({ share: webShare });
    share.mockResolvedValue({});
    expect(await shareOrCopy({ text: 'card', title: 'ignored' })).toBe('shared');
    expect(share).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledWith({ text: 'card' });
    expect(webShare).not.toHaveBeenCalled();
  });

  it('flag on, native: a real plugin error falls back to copy', async () => {
    vi.stubEnv('VITE_NATIVE_SHARE_SHEET', 'true');
    isNativePlatform.mockReturnValue(true);
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav({ clipboard: { writeText } });
    share.mockRejectedValue(new Error('Error sharing item'));
    expect(await shareOrCopy({ text: 'card' })).toBe('copied');
    expect(writeText).toHaveBeenCalledWith('card');
  });

  it('flag on, native: cancelling the sheet is dismissed, nothing copied', async () => {
    vi.stubEnv('VITE_NATIVE_SHARE_SHEET', 'true');
    isNativePlatform.mockReturnValue(true);
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav({ clipboard: { writeText } });
    share.mockRejectedValue(new Error('Share canceled'));
    expect(await shareOrCopy({ text: 'card' })).toBe('dismissed');
    expect(writeText).not.toHaveBeenCalled();
    share.mockRejectedValue({ message: 'Share cancelled' });
    expect(await shareOrCopy({ text: 'card' })).toBe('dismissed');
    expect(writeText).not.toHaveBeenCalled();
  });

  it('flag on, native: an error that merely mentions cancel is a failure, not a dismissal (falls back to copy)', async () => {
    vi.stubEnv('VITE_NATIVE_SHARE_SHEET', 'true');
    isNativePlatform.mockReturnValue(true);
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav({ clipboard: { writeText } });
    share.mockRejectedValue(new Error('Could not cancel the transfer: quota exceeded'));
    expect(await shareOrCopy({ text: 'card' })).not.toBe('dismissed');
    expect(writeText).toHaveBeenCalledWith('card');
  });

  it('flag on, web: unchanged, plugin never called', async () => {
    vi.stubEnv('VITE_NATIVE_SHARE_SHEET', 'true');
    const webShare = vi.fn().mockResolvedValue(undefined);
    setNav({ share: webShare });
    expect(await shareOrCopy({ text: 'card' })).toBe('shared');
    expect(webShare).toHaveBeenCalledTimes(1);
    expect(share).not.toHaveBeenCalled();
  });
});
