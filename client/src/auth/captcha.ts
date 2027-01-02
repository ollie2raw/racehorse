/**
 * The part of the bot check that every screen loads: when to run it, where to draw it, and what to tell the player. The widget itself
 * (turnstileWidget.ts) is loaded only when a site key is set and an auth call needs a token.
 *
 * Supabase is the only judge. A token we could not get is simply not sent: the call goes ahead, and only if Supabase refuses it does the
 * player see why. Tokens are single use, so every attempt asks for a new one.
 */
import { Capacitor } from '@capacitor/core';
import { captchaSiteKey } from '../config/captchaFeature';

export const CAPTCHA_FAILED_MESSAGE = 'The bot check didn’t pass. Try again.';
export const CAPTCHA_UNAVAILABLE_MESSAGE = 'The bot check couldn’t finish. Check your connection, turn off content blockers and try again.';
export const CAPTCHA_OFFLINE_MESSAGE = 'You appear to be offline. Check your connection and try again.';
export const CAPTCHA_NATIVE_MESSAGE = 'This app can’t show the bot check yet. Sign in at playracehorse.com instead.';
export const CAPTCHA_CANCELLED_MESSAGE = 'Bot check cancelled. Try again.';

export type CaptchaOutcome = { token?: string; unavailable?: string };

/** The player closed or cancelled the check: nothing must be sent. */
export class CaptchaCancelledError extends Error {
  constructor() {
    super(CAPTCHA_CANCELLED_MESSAGE);
  }
}

let busy = false;
const listeners = new Set<() => void>();
const hosts: HTMLElement[] = [];
let activeCancel: { host: HTMLElement | null; cancel: () => void } | null = null;
let queue: Promise<unknown> = Promise.resolve();

function setBusy(value: boolean): void {
  if (busy === value) return;
  busy = value;
  listeners.forEach((listener) => listener());
}

/** True while a challenge is running, so request timeouts can wait for the player. */
export const isCaptchaBusy = (): boolean => busy;
export function subscribeCaptcha(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A form offers a place for the widget, so it sits in the layout instead of over the fields. Returns the un-register. */
export function addCaptchaHost(host: HTMLElement): () => void {
  hosts.push(host);
  return () => {
    const index = hosts.lastIndexOf(host);
    if (index >= 0) hosts.splice(index, 1);
    if (activeCancel?.host === host) activeCancel.cancel();
  };
}

export function cancelCaptcha(): void {
  activeCancel?.cancel();
}

async function run(siteKey: string): Promise<CaptchaOutcome> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { unavailable: CAPTCHA_OFFLINE_MESSAGE };
  setBusy(true);
  try {
    const { runTurnstile } = await import('./turnstileWidget');
    const challenge = runTurnstile(siteKey, hosts.at(-1) ?? null);
    activeCancel = { host: hosts.at(-1) ?? null, cancel: challenge.cancel };
    return { token: await challenge.token };
  } catch (error) {
    if (error instanceof CaptchaCancelledError) throw error;
    return { unavailable: CAPTCHA_UNAVAILABLE_MESSAGE };
  } finally {
    activeCancel = null;
    setBusy(false);
  }
}

/** A token for one auth request. One challenge on screen at a time. Empty when there is no site key. */
export async function solveCaptcha(): Promise<CaptchaOutcome> {
  const siteKey = captchaSiteKey();
  if (!siteKey) return {};
  // Turnstile runs only on http(s) pages; the iOS app's origin is capacitor://localhost, which Cloudflare does not support.
  if (Capacitor.isNativePlatform()) return { unavailable: CAPTCHA_NATIVE_MESSAGE };
  const next = queue.then(() => run(siteKey));
  queue = next.catch(() => undefined);
  return next;
}

export function setCaptchaBusyForTests(value: boolean): void {
  setBusy(value);
}
export function resetCaptchaForTests(): void {
  busy = false;
  hosts.length = 0;
  activeCancel = null;
  queue = Promise.resolve();
}
