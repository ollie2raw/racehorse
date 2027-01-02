import { describe, expect, it } from 'vitest';
import { AVATARS, avatarArtUrl } from './avatarRegistry';

/** The ids of the art pack manifest (client/public/assets/avatars-v1/manifest.json). */
const ART_PACK_IDS = [
  'white-horse', 'black-horse', 'grey-horse', 'chestnut-horse', 'fox', 'rabbit', 'owl', 'raven', 'bull', 'wolf',
  'domino-knight', 'domino-king', 'horse-emblem', 'fox-emblem', 'horse-face-emblem',
];

describe('avatar registry', () => {
  it('lists exactly the fifteen characters of the art pack', () => {
    expect(AVATARS.map((avatar) => avatar.id)).toEqual(ART_PACK_IDS);
  });

  it('maps each id to its own fixed webp paths and uses ids the database accepts', () => {
    for (const { id, label, src, largeSrc } of AVATARS) {
      expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(id.length).toBeLessThanOrEqual(32);
      expect(label).not.toBe('');
      expect(src).toBe(`/assets/avatars-v1/webp/128/${id}.webp`);
      expect(largeSrc).toBe(`/assets/avatars-v1/webp/256/${id}.webp`);
      expect(avatarArtUrl(id)).toBe(src);
      expect(avatarArtUrl(id, true)).toBe(largeSrc);
    }
  });

  it('answers nothing for an unknown id or a path', () => {
    expect(avatarArtUrl('not-a-character')).toBeNull();
    expect(avatarArtUrl('__proto__')).toBeNull();
    expect(avatarArtUrl('../avatarRegistry', true)).toBeNull();
    expect(avatarArtUrl(null)).toBeNull();
  });
});
