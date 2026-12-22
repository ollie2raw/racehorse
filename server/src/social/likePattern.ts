/**
 * A value for a PostgREST `ilike.` filter that matches that exact name, ignoring case.
 *
 * `ilike` reads `%` and `_` as wildcards (usernames may contain `_`, so `a_b` would also match `axb`), and PostgREST turns `*` into `%`.
 * Backslash is the escape character. Returns null for a name containing `*`, which no account can have (usernames are letters, digits and
 * underscores), so the caller answers "not found" instead of sending a wildcard.
 */
export function exactIlikeValue(name: string): string | null {
  if (name.includes('*')) return null;
  return name.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
