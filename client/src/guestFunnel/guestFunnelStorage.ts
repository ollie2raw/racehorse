/**
 * Two small local markers for the guest funnel. Both are per device, expire after 30 minutes, hold no personal data and fail
 * soft (an unavailable store means today's behaviour: no invitation, no return).
 *  - trial: a practice game was started from the Daily Fritz hub, so its result card may carry the invitation.
 *  - return: where to take the visitor after they create an account. Only the two funnel modes are ever accepted; this is
 *    deliberately separate from the player-profile return path (auth/returnPath.ts), whose grammar stays untouched.
 * localStorage, not sessionStorage: an emailed confirmation link opens in a new tab that shares no session storage.
 */
export const FUNNEL_TTL_MS = 30 * 60 * 1000;
const TRIAL_KEY = 'rh.guestFunnel.trial.v1';
const RETURN_KEY = 'rh.guestFunnel.return.v1';

export type FunnelReturnMode = 'dailyFritz' | 'puzzleRush';
const RETURN_MODES: readonly string[] = ['dailyFritz', 'puzzleRush'];

function readAt(raw: string | null): { at: number; rest: Record<string, unknown> } | null {
  if (raw === null) return null;
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object') return null;
  const rest = parsed as Record<string, unknown>;
  const at = rest.at;
  return typeof at === 'number' && Number.isFinite(at) ? { at, rest } : null;
}

function fresh(at: number, now: number): boolean {
  return now - at <= FUNNEL_TTL_MS && now >= at - 60_000;
}

export function rememberGuestTrial(now: number = Date.now()): void {
  try { localStorage.setItem(TRIAL_KEY, JSON.stringify({ at: now })); } catch { /* storage unavailable: no invitation */ }
}

export function hasGuestTrial(now: number = Date.now()): boolean {
  try {
    const entry = readAt(localStorage.getItem(TRIAL_KEY));
    return Boolean(entry) && fresh(entry!.at, now);
  } catch {
    return false;
  }
}

export function clearGuestTrial(): void {
  try { localStorage.removeItem(TRIAL_KEY); } catch { /* ignore */ }
}

export function rememberFunnelReturn(mode: FunnelReturnMode, now: number = Date.now()): void {
  if (!RETURN_MODES.includes(mode)) return;
  try { localStorage.setItem(RETURN_KEY, JSON.stringify({ mode, at: now })); } catch { /* storage unavailable: no return */ }
}

/** Reads and removes the stored mode. Null when absent, expired, tampered or storage is unavailable. */
export function takeFunnelReturn(now: number = Date.now()): FunnelReturnMode | null {
  try {
    const raw = localStorage.getItem(RETURN_KEY);
    if (raw === null) return null;
    localStorage.removeItem(RETURN_KEY);
    const entry = readAt(raw);
    if (!entry || !fresh(entry.at, now)) return null;
    const mode = entry.rest.mode;
    return typeof mode === 'string' && RETURN_MODES.includes(mode) ? (mode as FunnelReturnMode) : null;
  } catch {
    return null;
  }
}

export function hasFunnelReturn(): boolean {
  try { return localStorage.getItem(RETURN_KEY) !== null; } catch { return false; }
}
