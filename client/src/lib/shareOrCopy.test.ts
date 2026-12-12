// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyText, shareOrCopy } from './shareOrCopy';

function setNav(patch: Record<string, unknown>) {
  for (const [k, v] of Object.entries(patch)) {
    Object.defineProperty(navigator, k, { value: v, configurable: true, writable: true });
  }
}

afterEach(() => {
  setNav({ clipboard: undefined, share: undefined });
  Reflect.deleteProperty(document, 'execCommand');
  vi.restoreAllMocks();
});

describe('shareOrCopy', () => {
  it('copies via the clipboard API', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav({ clipboard: { writeText }, share: undefined });
    expect(await shareOrCopy({ text: 'hi' })).toBe('copied');
    expect(writeText).toHaveBeenCalledWith('hi');
  });

  it('falls back to execCommand when the clipboard API rejects', async () => {
    setNav({ clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }, share: undefined });
    const exec = vi.fn().mockReturnValue(true);
    Object.defineProperty(document, 'execCommand', { value: exec, configurable: true });
    expect(await copyText('hi')).toBe(true);
    expect(exec).toHaveBeenCalledWith('copy');
    expect(document.querySelector('textarea')).toBeNull();
  });

  it('falls back to execCommand when navigator.clipboard is missing', async () => {
    setNav({ clipboard: undefined, share: undefined });
    Object.defineProperty(document, 'execCommand', { value: vi.fn().mockReturnValue(true), configurable: true });
    expect(await shareOrCopy({ text: 'hi' })).toBe('copied');
  });

  it('reports failed (never rejects) when nothing can copy', async () => {
    setNav({ clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }, share: undefined });
    Object.defineProperty(document, 'execCommand', { value: vi.fn().mockReturnValue(false), configurable: true });
    await expect(shareOrCopy({ text: 'hi' })).resolves.toBe('failed');
  });

  it('treats a dismissed native share as dismissed, not failed', async () => {
    const share = vi.fn().mockRejectedValue(new DOMException('x', 'AbortError'));
    const writeText = vi.fn();
    setNav({ share, clipboard: { writeText } });
    expect(await shareOrCopy({ text: 'hi' })).toBe('dismissed');
    expect(writeText).not.toHaveBeenCalled();
  });

  it('copies when the native share sheet errors for another reason', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav({ share: vi.fn().mockRejectedValue(new Error('boom')), clipboard: { writeText } });
    expect(await shareOrCopy({ text: 'hi' })).toBe('copied');
  });

  it('reports shared on native success', async () => {
    setNav({ share: vi.fn().mockResolvedValue(undefined) });
    expect(await shareOrCopy({ text: 'hi', title: 'T' })).toBe('shared');
  });
});
