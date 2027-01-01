import type { Request } from 'express';
import { childLogger } from '../logger';
import { isGuestBearerToken } from '../platform/auth/supabaseAuth';
import { supabaseFetch } from '../supabaseUtils';

const log = childLogger('guest-origin');

/**
 * `guest_origin` on daily_fritz_attempts and rush_runs (supabase/migrations/2027-01-01_daily_guest_origin.sql) records, when a play starts, that its player
 * was a guest. The database sets it and never changes it, so creating an account later cannot turn a guest result into a ranked one.
 *
 * The server and the SQL can be deployed in either order:
 *  - missing: the SQL is not applied. Queries leave the column out, and no guest may start a daily, so there is no guest result to exclude.
 *  - ready:   every competitive read excludes guest-origin rows, whatever GUEST_DAILY_PLAY_ENABLED says. Turning guests off never re-admits old results.
 *  - unknown: not checked yet, or the check failed. Reads ask for the exclusion; one answered "no such column" settles it and is repeated without.
 */
type ColumnState = 'unknown' | 'missing' | 'ready';

const RECHECK_MISSING_MS = 60_000;
const RECHECK_UNKNOWN_MS = 5_000;

let state: ColumnState = 'unknown';
let recheck: NodeJS.Timeout | null = null;

export function guestOriginState(): ColumnState {
  return state;
}

/** `,guest_origin` to append to a select list; empty until the column exists. */
export function guestOriginColumn(): string {
  return state === 'missing' ? '' : ',guest_origin';
}

/** PostgREST filter that keeps guest-origin rows out of a competitive read; empty until the column exists. */
export function excludeGuestOrigin(): string {
  return state === 'missing' ? '' : '&guest_origin=eq.false';
}

function isMissingColumn(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /guest_origin/.test(message) && /(42703|PGRST204|does not exist|could not find)/i.test(message);
}

export async function probeGuestOriginColumn(): Promise<ColumnState> {
  try {
    await Promise.all(['daily_fritz_attempts', 'rush_runs'].map((table) =>
      supabaseFetch(`/rest/v1/${table}?select=guest_origin&limit=0`, { method: 'GET', timeoutMs: 3_000 })));
    state = 'ready';
  } catch (error) {
    if (isMissingColumn(error)) state = 'missing';
    else if (state !== 'ready') {
      state = 'unknown';
      log.warn({ error: error instanceof Error ? error.message : String(error) }, 'could not check for the guest_origin column');
    }
  }
  return state;
}

/** Checks at boot and keeps checking until the column is there, so applying the SQL needs no restart. */
export async function watchGuestOriginColumn(): Promise<void> {
  const result = await probeGuestOriginColumn();
  if (result !== 'ready') scheduleRecheck(result === 'missing' ? RECHECK_MISSING_MS : RECHECK_UNKNOWN_MS);
}

function scheduleRecheck(delayMs: number): void {
  if (recheck) clearTimeout(recheck);
  recheck = setTimeout(() => {
    recheck = null;
    void watchGuestOriginColumn();
  }, delayMs);
  recheck.unref();
}

/**
 * A read whose path uses `guestOriginColumn()` or `excludeGuestOrigin()`. If the database says the column does not exist, the read is repeated once without
 * it: no column means no guest result was ever recorded, so there is nothing to hide and the dailies must keep working.
 */
export async function guestOriginFetch<T>(path: () => string, init?: Parameters<typeof supabaseFetch>[1]): Promise<T> {
  try {
    return await supabaseFetch<T>(path(), init);
  } catch (error) {
    if (!isMissingColumn(error)) throw error;
    // A late answer from before the SQL must not undo a newer check that found the column.
    if (state !== 'ready') {
      state = 'missing';
      scheduleRecheck(RECHECK_MISSING_MS);
    }
    return supabaseFetch<T>(path(), init);
  }
}

export function isGuestDailyPlayOpen(): boolean {
  return process.env.GUEST_DAILY_PLAY_ENABLED === 'true' && state === 'ready';
}

/** The switch covers sessions that already exist: a guest token is refused a new daily whenever guest play is not open. */
export async function isGuestDailyStartRefused(req: Pick<Request, 'headers'>): Promise<boolean> {
  if (isGuestDailyPlayOpen()) return false;
  const header = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  return isGuestBearerToken(header.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? null);
}

export const GUEST_DAILY_REFUSED = { error: 'Create a free account to play today’s challenge.', code: 'guest_play_off' } as const;

export function setGuestOriginStateForTests(next: ColumnState): void {
  state = next;
}
