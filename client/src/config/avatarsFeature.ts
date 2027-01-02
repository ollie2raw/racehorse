/**
 * Character avatars: a signed-in player picks an icon that replaces their initials circle.
 *
 * Off unless VITE_ENABLE_AVATARS is exactly "true" (build-time). Off means no query, no picker and the same markup as before.
 * Do not turn it on before supabase/migrations/2027-01-02_profiles_avatar_id.sql is applied.
 */
export function isAvatarsEnabled(value: unknown = import.meta.env.VITE_ENABLE_AVATARS): boolean {
  return value === 'true';
}
