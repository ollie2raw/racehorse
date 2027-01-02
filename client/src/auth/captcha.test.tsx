// @vitest-environment jsdom
/**
 * Bot check (Cloudflare Turnstile) on the auth calls Supabase protects once captcha is on: sign-up (a guest session is a sign-up),
 * password sign-in and password reset. No VITE_TURNSTILE_SITE_KEY: nothing loads and the calls are exactly as before.
 */
import { act, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ signIn: vi.fn(), signUp: vi.fn(), anonymous: vi.fn(), reset: vi.fn() }));
const native = vi.hoisted(() => ({ on: false }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => native.on, getPlatform: () => 'web' } }));
vi.mock('../config/guestPlayFeature', () => ({ isGuestPlayEnabled: () => true }));
vi.mock('../lib/analytics', () => ({ identifyUser: vi.fn(), resetAnalytics: vi.fn(), track: vi.fn() }));
vi.mock('./e2eDevAuth', () => ({ readE2eDevAuth: () => null, readMobileVisualIdentity: () => null }));
vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: true,
  getSupabaseConfigError: () => null,
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
      signInWithPassword: (...args: unknown[]) => calls.signIn(...args),
      signUp: (...args: unknown[]) => calls.signUp(...args),
      signInAnonymously: (...args: unknown[]) => calls.anonymous(...args),
      resetPasswordForEmail: (...args: unknown[]) => calls.reset(...args),
    },
  },
}));

const { AuthProvider, useAuth } = await import('./useAuth');
const { cancelCaptcha, resetCaptchaForTests } = await import('./captcha');

type Options = Record<string, (value?: string) => void> & { sitekey: string };
/** What the fake widget does when rendered. */
let behaviour: (options: Options) => void;
let issued = 0;
let rendered: Options[] = [];
const turnstile = {
  render: vi.fn((_host: HTMLElement, options: Options) => { rendered.push(options); queueMicrotask(() => behaviour(options)); return `w${rendered.length}`; }),
  remove: vi.fn(),
};
const solves = (options: Options) => options.callback(`token-${++issued}`);
const scripts = () => [...document.querySelectorAll<HTMLScriptElement>('script[src*="challenges.cloudflare.com"]')];
const serverRefuses = { data: { user: null, session: null }, error: { code: 'captcha_failed', message: 'captcha protection: request disallowed (no captcha_token found)' } };
const ok = { data: { user: null, session: null }, error: null };

const auth = () => renderHook(() => useAuth(), { wrapper: AuthProvider }).result;
async function run<T>(fn: () => Promise<T>): Promise<T> {
  let value!: T;
  await act(async () => { value = await fn(); });
  return value;
}

beforeEach(() => {
  vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '1x00000000000000000000AA');
  native.on = false;
  issued = 0;
  rendered = [];
  behaviour = solves;
  turnstile.render.mockClear();
  turnstile.remove.mockClear();
  (window as unknown as { turnstile?: unknown }).turnstile = turnstile;
  for (const mock of Object.values(calls)) mock.mockReset().mockResolvedValue(ok);
  resetCaptchaForTests();
});
afterEach(() => { vi.unstubAllEnvs(); delete (window as unknown as { turnstile?: unknown }).turnstile; scripts().forEach((s) => s.remove()); });

describe('with no site key', () => {
  it('loads nothing and calls Supabase exactly as before', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '');
    delete (window as unknown as { turnstile?: unknown }).turnstile;
    const a = auth();
    await run(() => a.current.signIn('a@b.test', 'secret1'));
    await run(() => a.current.ensureGuestSession());
    expect(calls.signIn).toHaveBeenCalledWith({ email: 'a@b.test', password: 'secret1' });
    expect(calls.anonymous.mock.calls[0]).toEqual([]);
    expect(scripts()).toHaveLength(0);
  });
});

describe('with a site key', () => {
  it('sends a fresh token on every protected call', async () => {
    const a = auth();
    await run(() => a.current.signIn('a@b.test', 'secret1'));
    await run(() => a.current.signIn('a@b.test', 'secret1'));
    await run(() => a.current.signUp('a@b.test', 'secret1', 'domino_king'));
    await run(() => a.current.ensureGuestSession());
    await run(() => a.current.resetPassword('a@b.test'));
    expect(calls.signIn.mock.calls.map(([c]) => c.options.captchaToken)).toEqual(['token-1', 'token-2']);
    expect(calls.signUp.mock.calls[0][0].options.captchaToken).toBe('token-3');
    expect(calls.signUp.mock.calls[0][0].options.data.username).toBe('domino_king');
    expect(calls.anonymous).toHaveBeenCalledWith({ options: { captchaToken: 'token-4' } });
    expect(calls.reset.mock.calls[0][1].captchaToken).toBe('token-5');
    expect(turnstile.remove).toHaveBeenCalledTimes(5);
    expect(rendered[0].sitekey).toBe('1x00000000000000000000AA');
  });

  it('shows one widget at a time when two calls overlap, and makes one guest session for a double tap', async () => {
    let open = 0;
    let most = 0;
    behaviour = (options) => { open += 1; most = Math.max(most, open); setTimeout(() => { open -= 1; solves(options); }, 5); };
    const a = auth();
    await run(() => Promise.all([a.current.ensureGuestSession(), a.current.ensureGuestSession(), a.current.resetPassword('a@b.test')]));
    expect(most).toBe(1);
    expect(calls.anonymous).toHaveBeenCalledTimes(1);
    expect(turnstile.render).toHaveBeenCalledTimes(2);
  });

  it('a widget error still lets Supabase decide, says why when it refuses, and a retry gets a new attempt', async () => {
    behaviour = (options) => options['error-callback']('300030');
    calls.signIn.mockResolvedValueOnce(serverRefuses);
    const a = auth();
    const first = await run(() => a.current.signIn('a@b.test', 'secret1'));
    expect(calls.signIn.mock.calls[0][0]).toEqual({ email: 'a@b.test', password: 'secret1' });
    expect(first.error).toBe('The bot check couldn’t finish. Check your connection, turn off content blockers and try again.');
    behaviour = solves;
    await run(() => a.current.signIn('a@b.test', 'secret1'));
    expect(calls.signIn.mock.calls[1][0].options.captchaToken).toBe('token-1');
  });

  it('a token Supabase rejects is explained without provider jargon', async () => {
    calls.signIn.mockResolvedValueOnce(serverRefuses);
    const a = auth();
    const result = await run(() => a.current.signIn('a@b.test', 'secret1'));
    expect(result.error).toBe('The bot check didn’t pass. Try again.');
  });

  it('a script that fails to load is reported, and the next try loads it again', async () => {
    delete (window as unknown as { turnstile?: unknown }).turnstile;
    calls.anonymous.mockResolvedValueOnce(serverRefuses);
    const a = auth();
    let pending!: Promise<{ error: string | null }>;
    await act(async () => { pending = a.current.ensureGuestSession(); await vi.waitFor(() => expect(scripts()).toHaveLength(1)); });
    await act(async () => { scripts()[0].onerror?.(new Event('error')); await pending; });
    expect((await pending).error).toMatch(/bot check couldn’t finish/);
    expect(scripts()).toHaveLength(0);
    await act(async () => { pending = a.current.ensureGuestSession(); await vi.waitFor(() => expect(scripts()).toHaveLength(1)); });
    expect(scripts()[0].src).toBe('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit');
    await act(async () => { (window as unknown as { turnstile: unknown }).turnstile = turnstile; scripts()[0].onload?.(new Event('load')); await pending; });
    expect(calls.anonymous).toHaveBeenLastCalledWith({ options: { captchaToken: 'token-1' } });
  });

  it('offline: no script request, and the reason is shown', async () => {
    delete (window as unknown as { turnstile?: unknown }).turnstile;
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    calls.signIn.mockResolvedValueOnce(serverRefuses);
    const a = auth();
    const result = await run(() => a.current.signIn('a@b.test', 'secret1'));
    expect(result.error).toBe('You appear to be offline. Check your connection and try again.');
    expect(scripts()).toHaveLength(0);
    online.mockRestore();
  });

  it('cancelling sends nothing', async () => {
    behaviour = () => cancelCaptcha();
    const a = auth();
    const result = await run(() => a.current.ensureGuestSession());
    expect(result.error).toBe('Bot check cancelled. Try again.');
    expect(calls.anonymous).not.toHaveBeenCalled();
  });

  it('in the iOS app nothing is loaded (Turnstile does not support that origin), and a refusal says where to go', async () => {
    native.on = true;
    calls.signIn.mockResolvedValueOnce(serverRefuses);
    const a = auth();
    const result = await run(() => a.current.signIn('a@b.test', 'secret1'));
    expect(turnstile.render).not.toHaveBeenCalled();
    expect(calls.signIn).toHaveBeenCalledWith({ email: 'a@b.test', password: 'secret1' });
    expect(result.error).toBe('This app can’t show the bot check yet. Sign in at playracehorse.com instead.');
  });
});

describe('where the widget goes', () => {
  it('renders in the form’s own slot, and in a bottom layer when there is no form', async () => {
    const { CaptchaSlot } = await import('./CaptchaSlot');
    const places: string[] = [];
    turnstile.render.mockImplementationOnce(record).mockImplementationOnce(record);
    function record(host: HTMLElement, options: Options) {
      places.push(host.closest('.rh-captcha--floating') ? 'layer' : host.closest('form') ? 'form' : 'elsewhere');
      queueMicrotask(() => behaviour(options));
      return 'w';
    }
    const a = auth();
    await run(() => a.current.resetPassword('a@b.test'));
    expect(document.querySelector('.rh-captcha--floating')).toBeNull();
    render(<form aria-label="account"><CaptchaSlot /></form>);
    await run(() => a.current.resetPassword('a@b.test'));
    expect(places).toEqual(['layer', 'form']);
  });
});
