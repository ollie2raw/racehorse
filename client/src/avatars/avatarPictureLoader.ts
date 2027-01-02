import type AvatarPicture from './AvatarPicture';

type Picture = typeof AvatarPicture;

let loaded: Picture | null = null;

export function loadedAvatarPicture(): Picture | null {
  return loaded;
}

/** Null when the download fails; the next mount tries again. */
export async function loadAvatarPicture(): Promise<Picture | null> {
  try {
    loaded = (await import('./AvatarPicture')).default;
  } catch {
    loaded = null;
  }
  return loaded;
}
