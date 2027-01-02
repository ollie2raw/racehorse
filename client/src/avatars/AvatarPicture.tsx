import { useState, type CSSProperties, type ReactNode } from 'react';
import { useAvatarUrl } from './avatarStore';
import './avatarArt.css';

const ART_STYLE: CSSProperties = {
  display: 'block',
  width: '100%',
  height: '100%',
  flex: '0 0 auto',
  objectFit: 'cover',
  borderRadius: '50%',
};

/** The part of AvatarArt that is fetched only when avatars are on. */
export default function AvatarPicture({ userId, large, children }: { userId: string; large?: boolean; children: ReactNode }) {
  const url = useAvatarUrl(userId, large);
  const [broken, setBroken] = useState<string | null>(null);
  if (!url || broken === url) return <>{children}</>;
  const pixels = large ? 256 : 128;
  return (
    <img
      className="rh-avatar-art"
      src={url}
      alt=""
      width={pixels}
      height={pixels}
      loading="lazy"
      decoding="async"
      draggable={false}
      style={ART_STYLE}
      onError={() => setBroken(url)}
    />
  );
}
