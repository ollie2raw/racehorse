import { useState, type CSSProperties, type ReactNode } from 'react';
import { useAvatarUrl } from './avatarStore';

const ART_STYLE: CSSProperties = {
  display: 'block',
  width: '100%',
  height: '100%',
  flex: '0 0 auto',
  objectFit: 'cover',
  borderRadius: 'inherit',
};

/**
 * Goes inside an initials circle, around the initials. Draws the player's picked character, and otherwise exactly the children.
 * Never pass an id for Fritz or a bot.
 */
export function AvatarArt({ userId, children }: { userId?: string | null; children: ReactNode }) {
  const url = useAvatarUrl(userId);
  const [broken, setBroken] = useState<string | null>(null);
  if (!url || broken === url) return <>{children}</>;
  return (
    <img
      className="rh-avatar-art"
      src={url}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      style={ART_STYLE}
      onError={() => setBroken(url)}
    />
  );
}
