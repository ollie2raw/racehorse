/**
 * Where to send a visitor after they sign in. Only an invite-style player profile path is ever stored or applied.
 * Accepted grammar: `/players/<name>` where <name> is 1 to 32 characters of [A-Za-z0-9_] (one trailing slash allowed).
 * Anything else, including every encoded or absolute form, returns null.
 */
const PATH_RE = /^\/players\/[A-Za-z0-9_]{1,32}\/?$/;
const STORAGE_KEY = 'rh.returnPath.v1';
export const RETURN_PATH_TTL_MS = 30 * 60 * 1000;

export function safeReturnPath(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 64 || !PATH_RE.test(raw)) return null;
  return raw.replace(/\/$/, '');
}

/** localStorage, not sessionStorage: an emailed confirmation link opens in a new tab that shares no session storage. */
export function rememberReturnPath(raw: unknown, now: number = Date.now()): void {
  const path = safeReturnPath(raw);
  if (!path) return;
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ path, at: now })); } catch { /* storage unavailable: today's behaviour */ }
}

/** True while an unconsumed return path is stored (read only; the guest funnel yields to it). */
export function hasPendingReturnPath(): boolean {
  try { return localStorage.getItem(STORAGE_KEY) !== null; } catch { return false; }
}

/** Reads and removes the stored path. Null when absent, expired, tampered or storage is unavailable. */
export function takeReturnPath(now: number = Date.now()): string | null {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === null) return null;
    localStorage.removeItem(STORAGE_KEY);
    const parsed: unknown = JSON.parse(stored);
    if (!parsed || typeof parsed !== 'object') return null;
    const { path, at } = parsed as { path?: unknown; at?: unknown };
    if (typeof at !== 'number' || !Number.isFinite(at) || now - at > RETURN_PATH_TTL_MS || now < at - 60_000) return null;
    return safeReturnPath(path);
  } catch {
    return null;
  }
}
