/**
 * The allowlist of character avatars. An id that is not here renders initials, and an id is never used to build a URL: it is only
 * looked up in this table.
 *
 * To add art: put `art/<id>.webp` (see art/README.md) and add one `{ id, label }` line to AVATAR_LIST. The database checks only the
 * shape of an id, so no migration is needed. Removing a line turns that pick back into initials for everyone who had it.
 */
export type Avatar = { id: string; label: string; url: string };

/** Display order in the picker. Empty until the art pack lands. */
export const AVATAR_LIST: ReadonlyArray<{ id: string; label: string }> = [];

// `no-inline`: Vite would otherwise inline small files as base64 into the first-load JavaScript. Only the short URL strings are
// bundled; an image is fetched when something draws it.
const ART = import.meta.glob<string>('./art/*.webp', { eager: true, query: '?url&no-inline', import: 'default' });

export const AVATARS: readonly Avatar[] = AVATAR_LIST.flatMap(({ id, label }) => {
  const url = ART[`./art/${id}.webp`];
  return url ? [{ id, label, url }] : [];
});

const URL_BY_ID = new Map(AVATARS.map((avatar) => [avatar.id, avatar.url]));

export function avatarArtUrl(id: string | null | undefined): string | null {
  return (id && URL_BY_ID.get(id)) || null;
}
