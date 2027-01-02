/** Cloudflare Turnstile: loads the script on first use and runs one challenge. Loaded lazily by captcha.ts. */
import { CaptchaCancelledError } from './captcha';
import './captcha.css';

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const LOAD_TIMEOUT_MS = 10_000;
/** A challenge that needs no click should answer well inside this; once it asks for a click the player gets longer. */
const SILENT_TIMEOUT_MS = 20_000;
const INTERACTIVE_TIMEOUT_MS = 120_000;

type TurnstileApi = {
  render: (host: HTMLElement, options: Record<string, unknown>) => string | undefined;
  remove: (widgetId: string) => void;
};
const api = (): TurnstileApi | undefined => (window as unknown as { turnstile?: TurnstileApi }).turnstile;

let loading: Promise<TurnstileApi> | null = null;

function loadScript(): Promise<TurnstileApi> {
  const ready = api();
  if (ready) return Promise.resolve(ready);
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      window.clearTimeout(timer);
      script.remove(); // the next attempt asks again
      loading = null;
      reject(new Error('turnstile_load_failed'));
    };
    const timer = window.setTimeout(fail, LOAD_TIMEOUT_MS);
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onerror = fail;
    script.onload = () => {
      const loaded = api();
      if (!loaded) return fail();
      window.clearTimeout(timer);
      loading = null;
      resolve(loaded);
    };
    document.head.appendChild(script);
  });
  return loading;
}

export function runTurnstile(siteKey: string, formSlot: HTMLElement | null): { token: Promise<string>; cancel: () => void } {
  let cancel: () => void = () => {};
  const token = new Promise<string>((resolve, reject) => {
    // With no form on screen (a "Play as guest" button) the widget gets its own layer at the bottom edge.
    const box = document.createElement('div');
    box.className = formSlot ? 'rh-captcha' : 'rh-captcha rh-captcha--floating';
    const status = document.createElement('p');
    status.className = 'rh-captcha__status';
    status.setAttribute('role', 'status');
    const widget = document.createElement('div');
    const cancelButton = document.createElement('button');
    cancelButton.type = 'button';
    cancelButton.className = 'rh-captcha__cancel';
    cancelButton.textContent = 'Cancel';
    box.append(status, widget, ...(formSlot ? [] : [cancelButton]));
    (formSlot ?? document.body).appendChild(box);
    status.textContent = 'Checking you’re human…';

    let widgetId: string | undefined;
    let settled = false;
    let timer = 0;
    const finish = (settle: () => void) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (widgetId !== undefined) api()?.remove(widgetId);
      box.remove();
      settle();
    };
    const fail = () => finish(() => reject(new Error('turnstile_failed')));
    const arm = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(fail, ms);
    };
    cancel = () => finish(() => reject(new CaptchaCancelledError()));
    cancelButton.onclick = cancel;

    loadScript().then((turnstile) => {
      if (settled) return;
      arm(SILENT_TIMEOUT_MS);
      widgetId = turnstile.render(widget, {
        sitekey: siteKey,
        theme: 'dark',
        size: 'flexible',
        appearance: 'interaction-only',
        retry: 'never',
        'refresh-expired': 'never',
        callback: (value: string) => finish(() => resolve(value)),
        'error-callback': () => {
          fail();
          return true; // handled here; Turnstile need not log it
        },
        'expired-callback': fail,
        'timeout-callback': fail,
        'before-interactive-callback': () => {
          box.dataset.interactive = 'true';
          status.textContent = 'Tick the box below to continue.';
          arm(INTERACTIVE_TIMEOUT_MS);
        },
      });
    }, fail);
  });
  return { token, cancel: () => cancel() };
}
