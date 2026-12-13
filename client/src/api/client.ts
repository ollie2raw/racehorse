/**
 * Shared API client for all Racehorse REST calls.
 *
 * Provides:
 * - Single auth header construction with try/catch and optional Content-Type
 * - Consistent ApiResult<T> return type (no thrown errors at the wrapper level)
 * - 401 handling: attempt one Supabase session refresh, then return auth error
 * - Typed response parsing with graceful JSON failure
 *
 * Usage:
 *   import { apiGet, apiPost, apiDelete } from '../api/client';
 *   const { data, error } = await apiGet<MyType>('/api/something');
 *
 * A raw fetch() skips all of the above. The few files that have a reason to make one (static assets, debug ingest,
 * unload-time keepalive, explicit-token flows) are listed with that reason in scripts/rawFetchGuard.test.ts, which fails
 * for any new one.
 */

import { supabase } from '../lib/supabase';
import { resolveGameServerUrl } from '../lib/gameServerUrl';
import { readE2eDevAuth } from '../auth/e2eDevAuth';
import { recordApiRequest } from '../debug/requestAudit';
import { clearCachedSession, getCachedSession, setCachedSession } from '../auth/sessionToken';

export type ApiResult<T> = {
  data: T | null;
  error: string | null;
  /** Stable application error code returned by the server, when available. */
  errorCode?: string;
  /** Structured non-OK response body for authority reconciliation/telemetry. */
  errorData?: Record<string, unknown>;
  status?: number;
};

/**
 * Build auth headers for a request.
 * Always includes Content-Type: application/json unless skipContentType is true.
 * Silently omits Authorization if session is unavailable.
 */
export async function getAuthHeaders(options?: {
  skipContentType?: boolean;
  requireToken?: boolean;
}): Promise<{ headers: Record<string, string>; hasToken: boolean }> {
  const headers: Record<string, string> = {};
  if (!options?.skipContentType) {
    headers['Content-Type'] = 'application/json';
  }

  const e2eAuth = readE2eDevAuth();
  if (e2eAuth) {
    headers['Authorization'] = `Bearer ${e2eAuth.token}`;
    headers['x-e2e-daily-fritz-user'] = e2eAuth.user.id;
    return { headers, hasToken: true };
  }

  if (!supabase) {
    return { headers, hasToken: false };
  }

  const client = supabase;
  try {
    // Served from the in-memory session when auth has already reported one;
    // only the first read before any auth event falls through to getSession().
    const { token } = await getCachedSession(async () => {
      const { data } = await client.auth.getSession();
      return {
        token: data.session?.access_token ?? null,
        userId: data.session?.user?.id ?? null,
      };
    });
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
      return { headers, hasToken: true };
    }
  } catch {
    // Session read failed — proceed without auth header
  }

  return { headers, hasToken: false };
}

/**
 * Attempt to refresh the Supabase session. Returns new token or null.
 * Used internally on 401 responses.
 */
async function refreshSession(): Promise<string | null> {
  if (!supabase) return null;
  try {
    const { data } = await supabase.auth.refreshSession();
    const token = data.session?.access_token ?? null;
    // A refresh invalidates whatever token the cache is holding.
    if (token) setCachedSession(token, data.session?.user?.id ?? null);
    else clearCachedSession();
    return token;
  } catch {
    clearCachedSession();
    return null;
  }
}

/**
 * Core fetch wrapper. Returns ApiResult<T> — never throws.
 * On 401: attempts one session refresh and retries once.
 */
const REQUEST_TIMEOUT_MS = 15_000;

async function apiFetch<T>(
  url: string,
  init: RequestInit,
  attempt = 1,
): Promise<ApiResult<T>> {
  let response: Response;
  // Merge caller's signal with a 15-second timeout so no request hangs forever
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), REQUEST_TIMEOUT_MS);
  // DEV-only request audit; no-op unless localStorage.REQUEST_AUDIT === '1'.
  // Recorded on attempt 1 only so a 401 refresh-retry doesn't read as a duplicate.
  if (attempt === 1) recordApiRequest(init.method ?? 'GET', url);
  const callerSignal = init.signal as AbortSignal | undefined;
  if (callerSignal) {
    callerSignal.addEventListener('abort', () => timeoutController.abort(), { once: true });
  }
  try {
    response = await fetch(url, { credentials: 'include', ...init, signal: timeoutController.signal });
  } catch (err) {
    clearTimeout(timeoutId);
    const isTimeout = err instanceof DOMException && err.name === 'AbortError';
    return {
      data: null,
      error: isTimeout ? 'Request timed out. Please try again.' : (err instanceof Error ? err.message : 'Network error'),
    };
  }
  clearTimeout(timeoutId);

  // 401 — try refresh once
  if (response.status === 401 && attempt === 1) {
    const hadToken = !!(init.headers as Record<string, string>)?.['Authorization'];
    const newToken = await refreshSession();
    if (newToken) {
      const retryInit: RequestInit = {
        ...init,
        headers: {
          ...((init.headers as Record<string, string>) ?? {}),
          Authorization: `Bearer ${newToken}`,
        },
      };
      return apiFetch<T>(url, retryInit, 2);
    }
    // Only signal session expiry if the request actually carried a token — an unauthenticated
    // request hitting a protected endpoint should not pop the sign-in modal.
    if (hadToken && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('rh:session-expired'));
    }
    // "again" only makes sense if there was a session to expire. A guest hitting
    // a protected endpoint (e.g. a shared /players/:username link) never had one
    // — telling them their session expired is factually wrong (P1-4).
    return {
      data: null,
      error: hadToken ? 'Session expired. Please sign in again.' : 'Sign in to continue.',
      errorCode: hadToken ? 'session_expired' : 'auth_required',
      status: 401,
    };
  }

  if (response.status === 204) {
    return { data: null, error: null, status: 204 };
  }

  if (!response.ok) {
    let errorMessage = `Request failed (${response.status})`;
    let errorCode: string | undefined;
    let errorData: Record<string, unknown> | undefined;
    try {
      const body = await response.json() as unknown;
      if (body && typeof body === 'object') {
        const record = body as Record<string, unknown>;
        errorData = record;
        if (typeof record.error === 'string') errorMessage = record.error;
        if (typeof record.code === 'string') errorCode = record.code;
      }
    } catch {
      try {
        const text = await response.text();
        if (text) errorMessage = text;
      } catch {
        /* ignore */
      }
    }
    return {
      data: null,
      error: errorMessage,
      ...(errorCode ? { errorCode } : {}),
      ...(errorData ? { errorData } : {}),
      status: response.status,
    };
  }

  try {
    const data = (await response.json()) as T;
    return { data, error: null, status: response.status };
  } catch {
    return { data: null, error: 'Invalid response format', status: response.status };
  }
}

/** Resolve the game server base URL — reuse the existing helper */
function serverUrl(): string {
  return resolveGameServerUrl();
}

export async function apiGet<T>(
  path: string,
  options?: { auth?: boolean; signal?: AbortSignal; headers?: Record<string, string>; cache?: RequestCache },
): Promise<ApiResult<T>> {
  const { headers } =
    options?.auth !== false
      ? await getAuthHeaders({ skipContentType: true })
      : { headers: {} as Record<string, string> };
  return apiFetch<T>(`${serverUrl()}${path}`, {
    method: 'GET',
    headers: { ...headers, ...(options?.headers ?? {}) },
    signal: options?.signal,
    // Opt-in only (e.g. 'no-store' to bypass the browser HTTP cache); omitted otherwise so other callers are unchanged.
    ...(options?.cache ? { cache: options.cache } : {}),
  });
}

export async function apiPost<T>(
  path: string,
  body: unknown,
  options?: {
    auth?: boolean;
    keepalive?: boolean;
    signal?: AbortSignal;
    headers?: Record<string, string>;
  },
): Promise<ApiResult<T>> {
  const { headers } =
    options?.auth !== false
      ? await getAuthHeaders()
      : { headers: { 'Content-Type': 'application/json' } };
  return apiFetch<T>(`${serverUrl()}${path}`, {
    method: 'POST',
    headers: { ...headers, ...(options?.headers ?? {}) },
    body: JSON.stringify(body),
    keepalive: options?.keepalive ?? false,
    signal: options?.signal,
  });
}

export async function apiDelete<T>(
  path: string,
  body?: unknown,
): Promise<ApiResult<T>> {
  const { headers } = await getAuthHeaders();
  return apiFetch<T>(`${serverUrl()}${path}`, {
    method: 'DELETE',
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

/**
 * Throw-on-error variants of the request helpers above.
 *
 * Several feature API modules (`tournamentApi`, `ghost/api`, `homeDailySummaryApi`,
 * `socialApi`) each declared their own 3-line `throwingGet` / `throwingPost`
 * wrapper over `apiGet` / `apiPost`. Same shape every time: call, `throw` on
 * `result.error`, return `result.data as T`. These are the shared version.
 *
 * `onError` lets a caller wrap the message before it throws (ghost turns a
 * transport failure into a "start the server" hint); the default throws a plain
 * `Error(message)`.
 */
type ApiThrowExtras = { onError?: (message: string, status?: number) => never };

function throwApiError(
  message: string,
  status: number | undefined,
  onError: ApiThrowExtras['onError'],
): never {
  if (onError) return onError(message, status);
  throw new Error(message);
}

export async function apiGetOrThrow<T>(
  path: string,
  options?: { auth?: boolean; signal?: AbortSignal; headers?: Record<string, string>; cache?: RequestCache } & ApiThrowExtras,
): Promise<T> {
  const { onError, ...rest } = options ?? {};
  const result = await apiGet<T>(path, rest);
  if (result.error) throwApiError(result.error, result.status, onError);
  return result.data as T;
}

export async function apiPostOrThrow<T>(
  path: string,
  body: unknown = {},
  options?: {
    auth?: boolean;
    keepalive?: boolean;
    signal?: AbortSignal;
    headers?: Record<string, string>;
  } & ApiThrowExtras,
): Promise<T> {
  const { onError, ...rest } = options ?? {};
  const result = await apiPost<T>(path, body, rest);
  if (result.error) throwApiError(result.error, result.status, onError);
  return result.data as T;
}

export async function apiDeleteOrThrow<T>(
  path: string,
  body: unknown = {},
  options?: ApiThrowExtras,
): Promise<T> {
  const result = await apiDelete<T>(path, body);
  if (result.error) throwApiError(result.error, result.status, options?.onError);
  return result.data as T;
}
