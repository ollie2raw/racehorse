/**
 * The allowlist of character avatars. An id that is not here renders initials and never reaches a URL: it is only looked up in this
 * table, and every path below is written out in full.
 *
 * The art is static files in client/public/assets/avatars-v1/ (transparent outside the circle, ring drawn in). `src` (128px) serves
 * circles up to about 48 CSS px, `largeSrc` (256px) the bigger ones. To add a character, ship its two files and add an entry: the
 * database checks only the shape of an id, so no migration is needed. Removing an entry turns that pick back into initials.
 * Labels are the manifest's displayName. Display order is picker order.
 */
export type Avatar = { id: string; label: string; src: string; largeSrc: string };

export const AVATARS: readonly Avatar[] = [
  {
    id: 'white-horse',
    label: 'White Horse',
    src: '/assets/avatars-v1/webp/128/white-horse.webp',
    largeSrc: '/assets/avatars-v1/webp/256/white-horse.webp',
  },
  {
    id: 'black-horse',
    label: 'Black Horse',
    src: '/assets/avatars-v1/webp/128/black-horse.webp',
    largeSrc: '/assets/avatars-v1/webp/256/black-horse.webp',
  },
  {
    id: 'grey-horse',
    label: 'Grey Horse',
    src: '/assets/avatars-v1/webp/128/grey-horse.webp',
    largeSrc: '/assets/avatars-v1/webp/256/grey-horse.webp',
  },
  {
    id: 'chestnut-horse',
    label: 'Chestnut Horse',
    src: '/assets/avatars-v1/webp/128/chestnut-horse.webp',
    largeSrc: '/assets/avatars-v1/webp/256/chestnut-horse.webp',
  },
  {
    id: 'fox',
    label: 'Fox',
    src: '/assets/avatars-v1/webp/128/fox.webp',
    largeSrc: '/assets/avatars-v1/webp/256/fox.webp',
  },
  {
    id: 'rabbit',
    label: 'Rabbit',
    src: '/assets/avatars-v1/webp/128/rabbit.webp',
    largeSrc: '/assets/avatars-v1/webp/256/rabbit.webp',
  },
  {
    id: 'owl',
    label: 'Owl',
    src: '/assets/avatars-v1/webp/128/owl.webp',
    largeSrc: '/assets/avatars-v1/webp/256/owl.webp',
  },
  {
    id: 'raven',
    label: 'Raven',
    src: '/assets/avatars-v1/webp/128/raven.webp',
    largeSrc: '/assets/avatars-v1/webp/256/raven.webp',
  },
  {
    id: 'bull',
    label: 'Bull',
    src: '/assets/avatars-v1/webp/128/bull.webp',
    largeSrc: '/assets/avatars-v1/webp/256/bull.webp',
  },
  {
    id: 'wolf',
    label: 'Wolf',
    src: '/assets/avatars-v1/webp/128/wolf.webp',
    largeSrc: '/assets/avatars-v1/webp/256/wolf.webp',
  },
  {
    id: 'domino-knight',
    label: 'Domino Knight',
    src: '/assets/avatars-v1/webp/128/domino-knight.webp',
    largeSrc: '/assets/avatars-v1/webp/256/domino-knight.webp',
  },
  {
    id: 'domino-king',
    label: 'Domino King',
    src: '/assets/avatars-v1/webp/128/domino-king.webp',
    largeSrc: '/assets/avatars-v1/webp/256/domino-king.webp',
  },
  {
    id: 'horse-emblem',
    label: 'Horse Emblem',
    src: '/assets/avatars-v1/webp/128/horse-emblem.webp',
    largeSrc: '/assets/avatars-v1/webp/256/horse-emblem.webp',
  },
  {
    id: 'fox-emblem',
    label: 'Fox Emblem',
    src: '/assets/avatars-v1/webp/128/fox-emblem.webp',
    largeSrc: '/assets/avatars-v1/webp/256/fox-emblem.webp',
  },
  {
    id: 'horse-face-emblem',
    label: 'Horse Face Emblem',
    src: '/assets/avatars-v1/webp/128/horse-face-emblem.webp',
    largeSrc: '/assets/avatars-v1/webp/256/horse-face-emblem.webp',
  },
];

const BY_ID = new Map(AVATARS.map((avatar) => [avatar.id, avatar]));

export function avatarArtUrl(id: string | null | undefined, large = false): string | null {
  const avatar = id ? BY_ID.get(id) : undefined;
  if (!avatar) return null;
  return large ? avatar.largeSrc : avatar.src;
}
