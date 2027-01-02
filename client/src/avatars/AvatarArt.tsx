import { useEffect, useState, type ReactNode } from 'react';
import { isAvatarsEnabled } from '../config/avatarsFeature';
import { loadAvatarPicture, loadedAvatarPicture } from './avatarPictureLoader';

/**
 * Goes inside an initials circle, around the initials. Draws the player's picked character, and otherwise exactly the children.
 * `large` is for circles over about 48 CSS px. Never pass an id for Fritz or a bot.
 *
 * Not React.lazy on purpose: a failed download must leave initials, not reach an error boundary.
 */
export function AvatarArt({ userId, large, children }: { userId?: string | null; large?: boolean; children: ReactNode }) {
  const wanted = isAvatarsEnabled() && Boolean(userId);
  const [Picture, setPicture] = useState(loadedAvatarPicture);
  useEffect(() => {
    if (!wanted || Picture) return;
    let mounted = true;
    void loadAvatarPicture().then((loaded) => {
      if (mounted) setPicture(() => loaded);
    });
    return () => {
      mounted = false;
    };
  }, [wanted, Picture]);
  if (!wanted || !Picture) return <>{children}</>;
  return <Picture userId={userId!} large={large}>{children}</Picture>;
}
