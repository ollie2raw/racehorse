/**
 * Recovery from a stale chunk after a deploy.
 *
 * When a new build lands, an already-open tab holds an index.html that points
 * at hashed chunks the new deploy no longer serves. The next lazy route the
 * user opens fails to import, and the page is stuck until they reload by hand.
 * One automatic reload fixes it, because the reload fetches a fresh entry HTML.
 *
 * This used to run from the global `error` and `unhandledrejection` handlers,
 * which meant it fired for *any* rejected promise whose message matched —
 * including a telemetry chunk that no user could notice failing. That reloaded
 * working apps out from under people, potentially mid-match. It now runs only
 * where a chunk failure has actually broken UI: from an ErrorBoundary, which
 * is what catches a failed `React.lazy` import.
 */

export const MODULE_IMPORT_RECOVERY_KEY = 'rh:module-import-recovery';

/**
 * At most one automatic reload per this window, per app version. Timestamped so
 * nothing has to clear it: a persistent chunk failure cannot loop (the stamp
 * outlives the reload), and a deploy a while later can still be recovered from.
 */
export const RECOVERY_WINDOW_MS = 10 * 60 * 1000;

/** The query key the reload adds, and strips before adding again. */
const CACHE_BUST_PARAM = 'rh_reload';

/**
 * Browser wordings for "a dynamic import did not load". They differ per engine
 * and the production report came from WebKit, so all four are matched.
 */
const CHUNK_FAILURE_PATTERNS = [
  /Importing a module script failed/i,
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Unable to preload CSS/i,
];

export type RecoveryOutcome = 'reloaded' | 'already-attempted' | 'ignored';

export type RecoveryDeps = {
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  reload: (href: string) => void;
  href: string;
  now?: () => number;
  /** Version of the running bundle; a reload that lands a new build resets the guard. */
  version?: string;
};

function currentVersion(): string {
  return String(import.meta.env.VITE_APP_VERSION ?? 'unknown');
}

function defaultDeps(): RecoveryDeps | null {
  if (typeof window === 'undefined') return null;
  let storage: Storage;
  try {
    // The property getter itself throws (SecurityError) when site data is blocked.
    storage = window.sessionStorage;
  } catch {
    // No guard is possible, so no automatic reload either.
    return null;
  }
  return { storage, ...locationDeps() };
}

function locationDeps(): Pick<RecoveryDeps, 'reload' | 'href'> {
  return {
    reload: (href) => window.location.replace(href),
    href: `${window.location.pathname}${window.location.search}${window.location.hash}`,
  };
}

export function isChunkLoadFailure(error: unknown): boolean {
  const message =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : typeof error === 'string'
        ? error
        : '';
  if (!message) return false;
  return CHUNK_FAILURE_PATTERNS.some((pattern) => pattern.test(message));
}

/** Adds a fresh cache-buster, replacing any left by a previous recovery. */
export function bustedHref(href: string, now: number = Date.now()): string {
  // Split on the FIRST '#' / '?' only: a later one belongs to the hash / query value.
  const hashAt = href.indexOf('#');
  const pathAndQuery = hashAt === -1 ? href : href.slice(0, hashAt);
  const hash = hashAt === -1 ? '' : href.slice(hashAt + 1);
  const queryAt = pathAndQuery.indexOf('?');
  const path = queryAt === -1 ? pathAndQuery : pathAndQuery.slice(0, queryAt);
  const query = queryAt === -1 ? '' : pathAndQuery.slice(queryAt + 1);
  const params = new URLSearchParams(query);
  params.delete(CACHE_BUST_PARAM);
  params.set(CACHE_BUST_PARAM, String(now));
  return `${path}?${params.toString()}${hash ? `#${hash}` : ''}`;
}

/** True when an automatic reload already ran for this version inside the window. */
function guardActive(raw: string | null, now: number, version: string): boolean {
  if (!raw) return false;
  try {
    const rec = JSON.parse(raw) as { t?: unknown; v?: unknown };
    if (typeof rec.t !== 'number' || rec.v !== version) return false;
    // A stamp from the future (clock change) is treated as active only briefly.
    const age = now - rec.t;
    return age >= 0 ? age < RECOVERY_WINDOW_MS : -age < RECOVERY_WINDOW_MS;
  } catch {
    // Legacy '1' marker or garbage: treat as a stamp from this moment so the
    // window still bounds reloads, rather than trusting or ignoring it forever.
    return raw === '1';
  }
}

/**
 * Bounded auto-recovery: one reload per window per app version. A persistent
 * failure therefore reloads once, then falls through to the error screen
 * ('already-attempted'); the stamp expires by time, never by a page load.
 */
export function recoverFromChunkLoadFailure(
  error: unknown,
  deps: RecoveryDeps | null = defaultDeps(),
): RecoveryOutcome {
  if (!deps) return 'ignored';
  if (!isChunkLoadFailure(error)) return 'ignored';

  const now = (deps.now ?? Date.now)();
  const version = deps.version ?? currentVersion();
  try {
    if (guardActive(deps.storage.getItem(MODULE_IMPORT_RECOVERY_KEY), now, version)) {
      return 'already-attempted';
    }
    deps.storage.setItem(MODULE_IMPORT_RECOVERY_KEY, JSON.stringify({ t: now, v: version }));
  } catch {
    // Storage unavailable (private mode, blocked cookies). Without a guard a
    // reload could loop, so decline rather than risk it.
    return 'already-attempted';
  }

  try {
    deps.reload(bustedHref(deps.href, now));
    return 'reloaded';
  } catch {
    return 'already-attempted';
  }
}

/**
 * Removes the cosmetic `rh_reload` param once the app has started. Purely URL
 * tidying: the loop guard is the sessionStorage stamp, so stripping the param
 * cannot re-enable a reload. Other params and the hash are kept; a no-op when
 * the param is absent, and never throws.
 */
export function stripCacheBustParam(
  loc: Pick<Location, 'pathname' | 'search' | 'hash'> | null = typeof window === 'undefined' ? null : window.location,
  replace: (url: string) => void = (url) => window.history.replaceState(window.history.state, '', url),
): boolean {
  try {
    if (!loc) return false;
    const params = new URLSearchParams(loc.search);
    if (!params.has(CACHE_BUST_PARAM)) return false;
    params.delete(CACHE_BUST_PARAM);
    const query = params.toString();
    replace(`${loc.pathname}${query ? `?${query}` : ''}${loc.hash}`);
    return true;
  } catch {
    return false;
  }
}

/** User-initiated reload ("Reload app"): not guarded, a click cannot loop. */
export function reloadApp(
  deps: Pick<RecoveryDeps, 'reload' | 'href'> | null = typeof window === 'undefined' ? null : locationDeps(),
): void {
  deps?.reload(bustedHref(deps.href));
}
