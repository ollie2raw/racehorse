/**
 * Who is looking, and the database client to ask with. AuthProvider sets it. Kept apart from the resolver so that first load carries
 * only this; everything else about avatars is fetched when VITE_ENABLE_AVATARS is on.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { useSyncExternalStore } from 'react';

let viewerId: string | null = null;
let client: SupabaseClient | null = null;
const listeners = new Set<() => void>();

export function setAvatarViewer(id: string | null, database: SupabaseClient | null): void {
  if (id === viewerId && database === client) return;
  viewerId = id;
  client = database;
  listeners.forEach((listener) => listener());
}

export function getAvatarViewer(): { id: string | null; database: SupabaseClient | null } {
  return { id: viewerId, database: client };
}

export function subscribeAvatarViewer(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAvatarViewerId(): string | null {
  return useSyncExternalStore(subscribeAvatarViewer, () => viewerId);
}
