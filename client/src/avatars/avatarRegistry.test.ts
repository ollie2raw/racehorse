import { describe, expect, it } from 'vitest';
import { AVATARS, AVATAR_LIST, avatarArtUrl } from './avatarRegistry';

/** Every file in art/ except the README, as inline data so its size can be checked. */
const ART = import.meta.glob<string>(['./art/*', '!./art/README.md'], { eager: true, query: '?inline', import: 'default' });
const fileNames = Object.keys(ART).map((path) => path.replace('./art/', ''));

describe('avatar art and list agree', () => {
  it('has one listed entry per art file and one webp file per entry', () => {
    const listed = AVATAR_LIST.map((entry) => `${entry.id}.webp`);
    expect([...fileNames].sort()).toEqual([...listed].sort());
    expect(new Set(listed).size).toBe(listed.length);
    expect(AVATARS).toHaveLength(listed.length);
  });

  it('uses ids the database accepts and files small enough to draw in a list', () => {
    for (const { id, label } of AVATAR_LIST) {
      expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(id.length).toBeLessThanOrEqual(32);
      expect(label).not.toBe('');
    }
    // Base64 is 4 characters per 3 bytes: 24 kB of art.
    for (const data of Object.values(ART)) expect(data.length).toBeLessThanOrEqual(33_000);
  });

  it('answers nothing for an unknown id or a path', () => {
    expect(avatarArtUrl('not-a-character')).toBeNull();
    expect(avatarArtUrl('__proto__')).toBeNull();
    expect(avatarArtUrl('../avatarRegistry')).toBeNull();
    expect(avatarArtUrl(null)).toBeNull();
  });
});
