import { isAvatarsEnabled } from '../config/avatarsFeature';
import { AVATARS } from './avatarRegistry';

/** The flag is on and there is at least one character to show. Anything less and the app behaves as it did before. */
export function avatarsActive(): boolean {
  return isAvatarsEnabled() && AVATARS.length > 0;
}
