/**
 * Who picked which character. Lists draw initials at once; the ids asked for in the same tick go out as one `profiles` select, and
 * answers are kept for the session. Any failure leaves initials. Signed-out viewers ask nothing (profiles is readable by signed-in
 * users only). Everything is forgotten when the viewer changes.
 */
import { useEffect, useSyncExternalStore } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { avatarArtUrl } from './avatarRegistry';
import { avatarsActive } from './avatarsActive';

const BATCH_LIMIT = 200;
const USER_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Handed over by AuthProvider with the viewer, so drawing a face never imports the database client. */
let client: SupabaseClient | null = null;
let viewerId: string | null = null;
/** Bumped on every viewer change, so an answer asked for by the previous account is dropped. */
let generation = 0;
/** The database has no avatar column yet: stop asking for this session. */
let unavailable = false;
const known = new Map<string, string | null>();
const asked = new Set<string>();
let queue: string[] = [];
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resetAvatarStore(): void {
  client = null;
  viewerId = null;
  generation += 1;
  unavailable = false;
  known.clear();
  asked.clear();
  queue = [];
  notify();
}

export function setAvatarViewer(id: string | null, database: SupabaseClient | null): void {
  if (id === viewerId && database === client) return;
  resetAvatarStore();
  client = database;
  viewerId = id;
  notify();
}

export function avatarDatabase(): SupabaseClient | null {
  return client;
}

/** Records the viewer's own pick after a successful save. */
export function rememberAvatar(userId: string, avatarId: string | null): void {
  known.set(userId, avatarId);
  notify();
}

export function isMissingColumnError(error: { code?: string; message?: string }): boolean {
  return error.code === '42703' || error.code === 'PGRST204' || /avatar_id.*does not exist/i.test(error.message ?? '');
}

async function fetchBatch(ids: string[], askedBy: number) {
  let rows: { id: string; avatar_id: string | null }[] | null = null;
  try {
    const result = await client!.from('profiles').select('id, avatar_id').in('id', ids);
    if (askedBy !== generation) return;
    if (result.error) {
      if (isMissingColumnError(result.error)) unavailable = true;
    } else {
      rows = (result.data ?? []) as { id: string; avatar_id: string | null }[];
    }
  } catch {
    if (askedBy !== generation) return;
  }
  // A failed id is not remembered, so the next row that shows this player asks again.
  ids.forEach((id) => asked.delete(id));
  if (rows) {
    const picked = new Map(rows.map((row) => [row.id, row.avatar_id]));
    // A save made while this was in flight is newer than the answer.
    ids.forEach((id) => {
      if (!known.has(id)) known.set(id, picked.get(id) ?? null);
    });
  }
  if (rows || unavailable) notify();
}

function flush() {
  const ids = queue;
  queue = [];
  for (let start = 0; start < ids.length; start += BATCH_LIMIT) {
    void fetchBatch(ids.slice(start, start + BATCH_LIMIT), generation);
  }
}

function requestAvatar(userId: string) {
  if (!viewerId || !client || unavailable || !USER_ID.test(userId) || known.has(userId) || asked.has(userId)) return;
  asked.add(userId);
  queue.push(userId);
  if (queue.length === 1) setTimeout(flush, 0);
}

export function useAvatarViewerId(): string | null {
  return useSyncExternalStore(subscribe, () => viewerId);
}

/** The stored id: undefined while unknown, null for initials. */
export function useAvatarChoice(userId: string | null | undefined): { avatarId: string | null | undefined; unavailable: boolean } {
  const viewer = useAvatarViewerId();
  const active = avatarsActive();
  const avatarId = useSyncExternalStore(subscribe, () => (active && userId ? known.get(userId) : undefined));
  const missing = useSyncExternalStore(subscribe, () => unavailable);
  useEffect(() => {
    if (active && userId) requestAvatar(userId);
  }, [active, userId, viewer]);
  return { avatarId, unavailable: missing };
}

/** The picture to draw for a player, or null for initials. */
export function useAvatarUrl(userId: string | null | undefined): string | null {
  return avatarArtUrl(useAvatarChoice(userId).avatarId);
}
