# Character art

One file per character: `<id>.webp`, square, 256x256, about 15 KB or less, transparent or full-bleed (it is clipped to a circle, so
keep the subject inside the central 80%). It is drawn as small as 20px, so it must read at that size.

`<id>` is lowercase letters, digits and single hyphens (`^[a-z0-9]+(-[a-z0-9]+)*$`), at most 32 characters, and never changes once
shipped (it is what the database stores).

Then add one `{ id, label }` line per file to `AVATAR_LIST` in `../avatarRegistry.ts`. `avatarRegistry.test.ts` fails if a file and
the list disagree.
