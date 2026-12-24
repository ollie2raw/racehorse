import { createHash, createHmac, timingSafeEqual } from 'crypto';
import type { Request, Response } from 'express';
import { childLogger } from '../../logger';
import { isAdminSecret } from './adminSecret';

/**
 * One gate for every operator route (Tier C, L5 item A).
 *
 *  - Identity: ONLY the `x-admin-secret` header opens an admin route. A user bearer token, a query parameter or a body field never does.
 *    There is no human admin identity on these routes (the secret is the operator credential), so there is no user-id allowlist to keep.
 *  - Step-up for destructive actions: a short-lived HMAC token in `x-admin-confirm`, bound to the action, the target and an expiry, keyed
 *    by ADMIN_STEPUP_SECRET (a different secret from ADMIN_SECRET, so one leaked value is not enough).
 *    ADMIN_STEPUP_MODE: off | observe (default: log "would refuse", proceed) | enforce (403 confirmation_required; no step-up secret set also refuses).
 *  - Audit: one structured line per attempt (action, target or a hash of it, outcome, final status). Never the secret or a raw user id.
 *    ADMIN_AUDIT_ENABLED is on unless exactly `false`.
 */
const log = childLogger('admin-audit');

export type AdminActionSpec = {
  /** Stable dotted name, for example `cutover.quiesce`. */
  action: string;
  /** What the action touches (a date, a mode, a user id). Part of the step-up token. */
  target?: string | null;
  /** Hash the target in the audit line (use for user ids). */
  sensitiveTarget?: boolean;
  destructive?: boolean;
  /** Status for a wrong or missing secret; routes keep the status they already answered with. Default 401. */
  deniedStatus?: 401 | 403;
  /** Test seam: the route's injected secret check. */
  isAdminSecretFn?: (value: unknown) => boolean;
};

export const ADMIN_CONFIRM_MAX_TTL_SEC = 15 * 60;

type StepUpMode = 'off' | 'observe' | 'enforce';
function stepUpMode(): StepUpMode {
  const raw = (process.env.ADMIN_STEPUP_MODE ?? '').trim().toLowerCase();
  return raw === 'off' || raw === 'enforce' ? raw : 'observe';
}
let warnedWeakStepUp = false;
/** The step-up key, or undefined when it is unset, shorter than 32 characters or the same as ADMIN_SECRET (all three count as not configured). */
function stepUpSecret(): string | undefined {
  const value = process.env.ADMIN_STEPUP_SECRET?.trim();
  const usable = Boolean(value) && value!.length >= 32 && value !== process.env.ADMIN_SECRET?.trim();
  if (!usable) {
    if (value && !warnedWeakStepUp) {
      warnedWeakStepUp = true;
      log.warn({ event: 'admin_stepup_secret_unusable' }, 'admin_stepup_secret_unusable');
    }
    return undefined;
  }
  return value;
}
export function resetAdminGuardWarningsForTests(): void { warnedWeakStepUp = false; }
const auditEnabled = (): boolean => process.env.ADMIN_AUDIT_ENABLED !== 'false';

const confirmPayload = (action: string, target: string, expiresAtSec: number): string => `rh-admin-confirm-v1|${action}|${target}|${expiresAtSec}`;
const sign = (secret: string, payload: string): string => createHmac('sha256', secret).update(payload).digest('hex');

/** `<expiresAtSec>.<hmac hex>`. The operator mints this offline (see docs/design/l5-admin-spectator-deletion.md). */
export function mintAdminConfirmToken(action: string, target: string, ttlSec: number, secret: string, nowSec = Date.now() / 1000): string {
  const expiresAtSec = Math.floor(nowSec + ttlSec);
  return `${expiresAtSec}.${sign(secret, confirmPayload(action, target, expiresAtSec))}`;
}

export function verifyAdminConfirmToken(token: unknown, action: string, target: string, secret: string | undefined, nowSec = Date.now() / 1000): boolean {
  if (typeof token !== 'string' || !secret) return false;
  const match = /^(\d{1,12})\.([0-9a-f]{64})$/.exec(token.trim());
  if (!match) return false;
  const expiresAtSec = Number(match[1]);
  if (expiresAtSec <= nowSec || expiresAtSec - nowSec > ADMIN_CONFIRM_MAX_TTL_SEC) return false;
  const expected = Buffer.from(sign(secret, confirmPayload(action, target, expiresAtSec)), 'hex');
  return timingSafeEqual(Buffer.from(match[2], 'hex'), expected);
}

const targetRef = (target: string | null | undefined, hash: boolean): string | null => {
  if (!target) return null;
  return hash ? createHash('sha256').update(target).digest('hex').slice(0, 12) : target.slice(0, 64);
};

function record(spec: AdminActionSpec, outcome: string, extra: Record<string, unknown> = {}): void {
  if (!auditEnabled()) return;
  log.info({ event: 'admin_action', action: spec.action, target: targetRef(spec.target, spec.sensitiveTarget === true), outcome, ...extra }, 'admin_action');
}

/** Returns true when the caller may proceed. When false the response has already been written. */
export function authorizeAdmin(req: Request, res: Response, spec: AdminActionSpec, nowSec = Date.now() / 1000): boolean {
  const check = spec.isAdminSecretFn ?? isAdminSecret;
  if (!check(req.get('x-admin-secret'))) {
    record(spec, 'denied_secret');
    const status = spec.deniedStatus ?? 401;
    res.status(status).json({ error: status === 403 ? 'Forbidden' : 'Unauthorized' });
    return false;
  }

  if (spec.destructive) {
    const mode = stepUpMode();
    if (mode !== 'off') {
      const valid = verifyAdminConfirmToken(req.get('x-admin-confirm'), spec.action, spec.target ?? '-', stepUpSecret(), nowSec);
      if (!valid) {
        if (mode === 'enforce') {
          record(spec, 'denied_stepup');
          res.status(403).json({ error: 'confirmation_required' });
          return false;
        }
        log.warn({ event: 'admin_action', action: spec.action, outcome: 'stepup_would_refuse' }, 'stepup_would_refuse');
      }
    }
  }

  record(spec, 'authorized');
  if (typeof res.on === 'function') {
    res.on('finish', () => record(spec, 'completed', { status: res.statusCode }));
  }
  return true;
}
