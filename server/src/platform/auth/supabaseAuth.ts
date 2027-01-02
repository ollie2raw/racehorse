import type express from 'express';
import {
  AuthUnavailableError,
  authResolutionCacheSize,
  resetAuthResolutionForTests,
  resolveAccessToken,
  type AuthResolution,
} from './authResolution';
import { findProductionSupabaseVars, isHostedProduction } from '../env/productionSupabaseGuard';

/**
 * Token verification lives in `authResolution.ts` (single-flight, bounded concurrency, classified retries, 15s/10s
 * caches keyed by sha256). This module only adapts it to the historical `string | null` API:
 * authenticated => user id; no token / rejected => null; `auth_unavailable` => THROWS `AuthUnavailableError`, so a
 * transient provider failure can never be mistaken for "signed out".
 */

async function resolveOrThrow(token: string | null | undefined): Promise<Exclude<AuthResolution, { kind: 'auth_unavailable' }>> {
  const resolution = await resolveAccessToken(token);
  if (resolution.kind === 'auth_unavailable') throw new AuthUnavailableError(resolution.retryAfterMs, resolution.reason);
  return resolution;
}

/** Test-only: drop all cached token validations (and in-flight/cool-down state). */
export function resetAuthenticatedUserIdCache(): void {
  resetAuthResolutionForTests();
}

/** Test-only: current number of cached token validations. */
export function authenticatedUserIdCacheSize(): number {
  return authResolutionCacheSize();
}

/** Explicit per-process opt-in for the e2e identity shim; set only by the owned e2e harness (client/playwright.config.ts). */
export const E2E_AUTH_SHIM_ENV = 'E2E_AUTH_SHIM';

/**
 * The e2e identity shim (`Bearer e2e-daily-fritz` + `x-e2e-daily-fritz-user`) authenticates as ANY uuid, so it fails
 * closed. All of these must hold: an explicit `E2E_AUTH_SHIM=1` opt-in; not a hosted runtime (NODE_ENV=production, or
 * Render/Vercel even with NODE_ENV unset or wrong); and no production Supabase project anywhere in the environment —
 * deliberately NOT overridable by RACEHORSE_ALLOW_PRODUCTION_SUPABASE, which exists for throwaway-user scripts and must
 * never also mean "anyone may impersonate any user".
 */
export function isE2eAuthBypassAllowed(env: Record<string, string | undefined> = process.env): boolean {
  const optIn = env[E2E_AUTH_SHIM_ENV]?.trim().toLowerCase();
  if (optIn !== '1' && optIn !== 'true') return false;
  if (isHostedProduction(env)) return false;
  if (findProductionSupabaseVars(env).length > 0) return false;
  return true;
}

export async function getAuthenticatedUserId(req: express.Request): Promise<string | null> {
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();
  if (token === 'e2e-daily-fritz' && isE2eAuthBypassAllowed()) {
    const headerUser = req.headers['x-e2e-daily-fritz-user'];
    const fromHeader = typeof headerUser === 'string' ? headerUser.trim() : '';
    if (fromHeader) return fromHeader;
    const fromEnv = process.env.E2E_DAILY_FRITZ_USER_ID?.trim();
    if (fromEnv) return fromEnv;
  }
  return getAuthenticatedUserIdFromToken(token ?? null);
}

/**
 * AU-8 (HARDENING_PLAN §6.3): the single canonical "verify a Bearer token → verified user id (or null)" entry point.
 * Throws `AuthUnavailableError` when verification could not be completed (see top of file); null means "no/invalid credentials".
 */
export async function verifyBearerToken(token: string | null | undefined): Promise<string | null> {
  return getAuthenticatedUserIdFromToken(token ?? null);
}

/**
 * Whether a bearer token belongs to a guest (a Supabase anonymous session). Answers from the same cached, de-duplicated
 * resolution as `verifyBearerToken`. False for a token that does not verify. Throws `AuthUnavailableError` when
 * verification is unavailable: "could not check" must not read as "not a guest".
 */
export async function isGuestBearerToken(token: string | null | undefined): Promise<boolean> {
  if (!token) return false;
  const resolution = await resolveOrThrow(token);
  return resolution.kind === 'authenticated' && resolution.isAnonymous;
}

/**
 * Whether this request is made with a guest session (guest sessions are unranked everywhere). Call it after the request has
 * authenticated. The e2e identity shim is not a Supabase token and is never a guest.
 */
export async function isGuestRequest(req: express.Request): Promise<boolean> {
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  const token = authHeader.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? null;
  if (token === 'e2e-daily-fritz' && isE2eAuthBypassAllowed()) return false;
  return isGuestBearerToken(token);
}

export async function getAuthenticatedUserIdFromToken(token: string | null): Promise<string | null> {
  if (!token) return null;
  const resolution = await resolveOrThrow(token);
  return resolution.kind === 'authenticated' ? resolution.userId : null;
}
