/**
 * A Puzzle Rush request that fails because the database behind the server does not have the schema this build
 * writes (the 2026-10-13 assignment/atomic-completion migration, or a different Supabase project than expected) is a
 * deployment/schema problem, not a bug in the request. It must be recognisable in logs and Sentry, and it must not be
 * reported to the player as a generic failure that looks like a transient 500.
 *
 * PostgREST/Postgres signals, as they appear inside `supabaseFetch`'s "Supabase request failed: <status> <body>":
 *   PGRST204  column not found in the schema cache (e.g. rush_runs.assigned_puzzle_ids)
 *   PGRST205  table not found in the schema cache
 *   PGRST202  function not found / signature mismatch (e.g. claim_rush_completion_v2)
 *   42703     undefined_column
 *   42883     undefined_function
 *   42P01     undefined_table
 */
const SCHEMA_SIGNAL = /\b(PGRST204|PGRST205|PGRST202|42703|42883|42P01)\b/;

export function isRushSchemaMismatch(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return message.includes('Supabase request failed') && SCHEMA_SIGNAL.test(message);
}

/** The first schema signal in the message, for a log field and a Sentry tag (never the response body). */
export function rushSchemaMismatchCode(error: unknown): string | null {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return message.match(SCHEMA_SIGNAL)?.[1] ?? null;
}

export const RUSH_SCHEMA_UNAVAILABLE_CODE = 'rush_schema_unavailable';
export const RUSH_SCHEMA_UNAVAILABLE_MESSAGE = 'Puzzle Rush is temporarily unavailable. Please try again later.';
