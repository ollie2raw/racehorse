import { Capacitor, registerPlugin } from '@capacitor/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isNativeShareSheetEnabled } from '../config/nativeShareSheet';

/**
 * What happened to a share request.
 * - `shared`: the native share sheet completed.
 * - `copied`: the text is on the clipboard.
 * - `dismissed`: the player closed the native share sheet; not an error.
 * - `failed`: nothing was shared or copied (no clipboard access, or it refused).
 */
export type ShareOutcome = 'shared' | 'copied' | 'dismissed' | 'failed';

/** Legacy copy path for browsers without `navigator.clipboard` (or a blocked one). */
function copyWithExecCommand(text: string): boolean {
  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') return false;
  const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.setAttribute('aria-hidden', 'true');
  area.style.position = 'fixed';
  area.style.top = '0';
  area.style.left = '-9999px';
  area.style.opacity = '0';
  document.body.appendChild(area);
  try {
    area.select();
    area.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
    // select() moved focus onto the throwaway textarea; hand it back.
    if (previouslyFocused && previouslyFocused.isConnected) previouslyFocused.focus({ preventScroll: true });
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* permission denied / insecure context: fall through to the legacy path */
  }
  return copyWithExecCommand(text);
}

/**
 * Native iOS share sheet (behind VITE_NATIVE_SHARE_SHEET, off by default, native platform only). The native `Share` plugin is registered through
 * Capacitor core, with no web implementation: nothing imports the `@capacitor/share` JS (its web code would grow the bundle); the npm package
 * stays in package.json only so `cap sync ios` installs the native side. Resolves `shared` when the sheet completed, `dismissed` when the player
 * cancelled (iOS rejects with "Share canceled"), `failed` on any other error so the caller falls back to the clipboard.
 */
const NativeShare = registerPlugin<{ share(options: { text?: string }): Promise<unknown> }>('Share');

async function tryNativeShareSheet(text: string): Promise<'shared' | 'dismissed' | 'failed'> {
  try {
    await NativeShare.share({ text });
    return 'shared';
  } catch (error) {
    const message = (error as { message?: unknown } | null)?.message;
    return typeof message === 'string' && /^share cancell?ed\.?$/i.test(message.trim()) ? 'dismissed' : 'failed';
  }
}

/** Native share when available, otherwise clipboard. Never rejects. */
export async function shareOrCopy(payload: { text: string; title?: string }): Promise<ShareOutcome> {
  if (isNativeShareSheetEnabled() && Capacitor.isNativePlatform()) {
    const native = await tryNativeShareSheet(payload.text);
    if (native !== 'failed') return native;
    return (await copyText(payload.text)) ? 'copied' : 'failed';
  }
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share(payload.title ? { title: payload.title, text: payload.text } : { text: payload.text });
      return 'shared';
    } catch (error) {
      if ((error as { name?: unknown } | null)?.name === 'AbortError') return 'dismissed';
      /* share sheet itself broke: try the clipboard instead */
    }
  }
  return (await copyText(payload.text)) ? 'copied' : 'failed';
}

/** `shared` = native sheet completed; `copied` = on the clipboard. Never conflate them in copy. */
export type ShareStatus = 'idle' | 'shared' | 'copied' | 'failed';

/** Button label for a share status. Native success says Shared, only a real copy says Copied. */
export function shareButtonLabel(status: ShareStatus, idleLabel: string): string {
  if (status === 'shared') return 'Shared';
  if (status === 'copied') return 'Copied';
  if (status === 'failed') return 'Couldn’t copy';
  return idleLabel;
}

/** Share-button state: `shared` / `copied` / `failed` clear themselves after a moment. */
export function useShareFeedback(resetMs = 2000) {
  const [status, setStatus] = useState<ShareStatus>('idle');
  const timer = useRef<number | null>(null);
  // Bumped by reset() and unmount so a share that resolves late cannot flip a
  // button that now belongs to different text, or schedule a timer after unmount.
  const generation = useRef(0);

  const clear = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(
    () => () => {
      generation.current += 1;
      clear();
    },
    [clear],
  );

  const reset = useCallback(() => {
    generation.current += 1;
    clear();
    setStatus('idle');
  }, [clear]);

  const share = useCallback(
    async (payload: { text: string; title?: string }): Promise<ShareOutcome> => {
      const started = generation.current;
      const outcome = await shareOrCopy(payload);
      if (outcome === 'dismissed' || started !== generation.current) return outcome;
      clear();
      setStatus(outcome === 'failed' ? 'failed' : outcome === 'shared' ? 'shared' : 'copied');
      timer.current = window.setTimeout(() => setStatus('idle'), resetMs);
      return outcome;
    },
    [clear, resetMs],
  );

  return { status, share, reset };
}
