/**
 * Saves the signed-in player's own pick, the same way the username is saved: a direct update of their own `profiles` row. The
 * database enforces the rest (own row only, shape of the id, no guests).
 */
import { AVATARS } from './avatarRegistry';
import { rememberAvatar } from './avatarStore';
import { isAvatarsEnabled } from '../config/avatarsFeature';
import { getAvatarViewer } from './avatarViewer';

const SAVE_TIMEOUT_MS = 10_000;
export const SAVE_FAILED = "Couldn't save your character. Check your connection and try again.";

type SaveResult = { error: string | null };

const inFlight = new Map<string, Promise<SaveResult>>();

async function write(userId: string, avatarId: string | null): Promise<SaveResult> {
  const { database } = getAvatarViewer();
  if (!database) return { error: SAVE_FAILED };
  // A save that times out is cancelled, so it cannot land on top of a later pick.
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      Promise.resolve(database.from('profiles').update({ avatar_id: avatarId }).eq('id', userId).select('avatar_id').abortSignal(controller.signal).single()),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error('timeout'));
        }, SAVE_TIMEOUT_MS);
      }),
    ]);
    if (result.error) return { error: SAVE_FAILED };
    rememberAvatar(userId, avatarId);
    return { error: null };
  } catch {
    return { error: SAVE_FAILED };
  } finally {
    clearTimeout(timer);
  }
}

export function saveAvatar(userId: string, avatarId: string | null): Promise<SaveResult> {
  if (!isAvatarsEnabled() || (avatarId !== null && !AVATARS.some((avatar) => avatar.id === avatarId))) {
    return Promise.resolve({ error: SAVE_FAILED });
  }
  const key = `${userId}:${avatarId}`;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const request = write(userId, avatarId).finally(() => inFlight.delete(key));
  inFlight.set(key, request);
  return request;
}
