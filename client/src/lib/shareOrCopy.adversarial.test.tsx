// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyText, shareButtonLabel, shareOrCopy, useShareFeedback } from './shareOrCopy';

function setNav(patch: Record<string, unknown>) {
  for (const [k, v] of Object.entries(patch)) {
    Object.defineProperty(navigator, k, { value: v, configurable: true, writable: true });
  }
}

afterEach(() => {
  setNav({ clipboard: undefined, share: undefined });
  Reflect.deleteProperty(document, 'execCommand');
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('shareOrCopy edge cases', () => {
  it('treats a non-DOMException AbortError as dismissed', async () => {
    const err = Object.assign(new Error('x'), { name: 'AbortError' });
    setNav({ share: vi.fn().mockRejectedValue(err), clipboard: { writeText: vi.fn() } });
    expect(await shareOrCopy({ text: 'hi' })).toBe('dismissed');
  });

  it('returns focus to the previously focused element after the legacy copy', async () => {
    Object.defineProperty(document, 'execCommand', { value: vi.fn().mockReturnValue(true), configurable: true });
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    expect(await copyText('hi')).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(document.querySelector('textarea')).toBeNull();
    input.remove();
  });

  it('cleans up the textarea when execCommand throws', async () => {
    Object.defineProperty(document, 'execCommand', {
      value: vi.fn(() => {
        throw new Error('nope');
      }),
      configurable: true,
    });
    expect(await copyText('hi')).toBe(false);
    expect(document.querySelector('textarea')).toBeNull();
  });

  it('shares by title only when given one', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    setNav({ share });
    await shareOrCopy({ text: 'a' });
    await shareOrCopy({ text: 'a', title: 'T' });
    expect(share).toHaveBeenNthCalledWith(1, { text: 'a' });
    expect(share).toHaveBeenNthCalledWith(2, { title: 'T', text: 'a' });
  });
});

describe('useShareFeedback outcomes', () => {
  async function run(nav: Record<string, unknown>) {
    setNav(nav);
    const { result } = renderHook(() => useShareFeedback());
    await act(async () => {
      await result.current.share({ text: 'x' });
    });
    return result.current.status;
  }

  it('native success is shared, never copied', async () => {
    const writeText = vi.fn();
    expect(await run({ share: vi.fn().mockResolvedValue(undefined), clipboard: { writeText } })).toBe('shared');
    expect(writeText).not.toHaveBeenCalled();
  });

  it('a non-Abort native failure falls back to a real copy', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    expect(await run({ share: vi.fn().mockRejectedValue(new Error('boom')), clipboard: { writeText } })).toBe('copied');
    expect(writeText).toHaveBeenCalledWith('x');
  });

  it('clipboard denied falls to execCommand, which counts as copied', async () => {
    Object.defineProperty(document, 'execCommand', { value: vi.fn().mockReturnValue(true), configurable: true });
    expect(
      await run({ share: undefined, clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } }),
    ).toBe('copied');
  });

  it('native failure plus no copy path is failed', async () => {
    Object.defineProperty(document, 'execCommand', { value: vi.fn().mockReturnValue(false), configurable: true });
    expect(
      await run({
        share: vi.fn().mockRejectedValue(new Error('boom')),
        clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
      }),
    ).toBe('failed');
  });

  it('labels never call a native share Copied', () => {
    expect(shareButtonLabel('shared', 'Share')).toBe('Shared');
    expect(shareButtonLabel('copied', 'Share')).toBe('Copied');
    expect(shareButtonLabel('failed', 'Share')).toBe('Couldn’t copy');
    expect(shareButtonLabel('idle', 'Share')).toBe('Share');
  });
});

describe('useShareFeedback', () => {
  it('clears itself after the reset delay and leaves no timer on unmount', async () => {
    vi.useFakeTimers();
    setNav({ clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    const { result, unmount } = renderHook(() => useShareFeedback(2000));
    await act(async () => {
      await result.current.share({ text: 'x' });
    });
    expect(result.current.status).toBe('copied');
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(result.current.status).toBe('idle');
    await act(async () => {
      await result.current.share({ text: 'x' });
    });
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a share that resolves after unmount schedules no timer', async () => {
    vi.useFakeTimers();
    let resolve!: () => void;
    setNav({ share: vi.fn(() => new Promise<void>((r) => (resolve = r))) });
    const { result, unmount } = renderHook(() => useShareFeedback(2000));
    let p!: Promise<unknown>;
    act(() => {
      p = result.current.share({ text: 'x' });
    });
    unmount();
    resolve();
    await p;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reset() while a share is in flight discards its late result', async () => {
    let resolve!: () => void;
    setNav({ share: vi.fn(() => new Promise<void>((r) => (resolve = r))) });
    const { result } = renderHook(() => useShareFeedback(2000));
    let p!: Promise<unknown>;
    act(() => {
      p = result.current.share({ text: 'old' });
    });
    act(() => result.current.reset());
    await act(async () => {
      resolve();
      await p;
    });
    expect(result.current.status).toBe('idle');
  });

  it('reports failed and a dismissed share leaves status idle', async () => {
    setNav({ share: vi.fn().mockRejectedValue(new DOMException('x', 'AbortError')) });
    const { result } = renderHook(() => useShareFeedback());
    await act(async () => {
      await result.current.share({ text: 'x' });
    });
    expect(result.current.status).toBe('idle');
  });
});
