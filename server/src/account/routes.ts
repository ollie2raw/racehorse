import { Router } from 'express';
import { supabaseFetch } from '../supabaseUtils';
import { requireAuth } from '../social/socialAuth';
import { isGuestBearerToken } from '../platform/auth/supabaseAuth';
import { childLogger } from '../logger';
import { sendServerError } from '../http/errors';
import {
  accountDeleteReauthMaxAgeMs,
  accountDeleteReauthMode,
  beginDeletion,
  bearerTokenFromHeader,
  endDeletion,
  isSignInFresh,
  markDeleted,
  takeDeleteAttempt,
  wasRecentlyDeleted,
} from './deleteGuards';

const log = childLogger('account');

/**
 * Account deletion.
 *
 * Deletes the **auth user**, not the profile row. Every table that belongs to
 * a player hangs off `auth.users` with `on delete cascade` — profiles,
 * friends, ranked_games.player_id, ghost_profiles, daily_fritz_attempts,
 * puzzle_rush runs — so removing the auth user is what actually erases the
 * account. Deleting `profiles` alone would leave a sign-in-able account with
 * no profile, which is worse than not deleting at all.
 *
 * What deliberately survives:
 *
 *  - `ranked_games` rows where the deleted user was the *opponent*.
 *    `opponent_id` is a bare uuid with no foreign key, so those rows are
 *    untouched and the other player's rating history stays intact and
 *    recomputable. The cost is that the id no longer resolves to a profile, so
 *    an opponent shows as unknown. Anonymising them instead would be a bigger
 *    change with no better outcome for the surviving player, and rewriting
 *    them would corrupt the very history it is meant to protect.
 *  - `matches.winner_user_id` / `loser_user_id` and the tournament tables,
 *    which are `on delete set null` — the match happened, the player is gone.
 *
 *  - `room_match_logs` rows (and `mp_authority_events` verification failures)
 *    are scrubbed first, by `anonymise_deleted_user(uuid)`: the player's id
 *    and username sit in arrays and JSON columns a foreign key cannot reach.
 *    The function swaps them for a random placeholder id per player per log and "Deleted player"
 *    and keeps scores, moves and the opponent's side. See
 *    docs/audits/user-data-after-deletion-2026-12-22.md.
 *
 * This needs the service-role key. `supabaseFetch` uses it by default.
 */
/** On unless exactly `false` (kill switch; off is exactly the behaviour before the function existed). */
export function isAnonymiseOnAccountDeleteEnabled(): boolean {
  return process.env.ANONYMISE_ON_ACCOUNT_DELETE !== 'false';
}

/** Warned once per process when the function looks missing, so the owner can see it without a line per deletion. */
let warnedAnonymiseUnavailable = false;
export function resetAnonymiseUnavailableWarningForTests(): void {
  warnedAnonymiseUnavailable = false;
}

/** PostgREST answers 404 (PGRST202) for an unknown function. Only the verdict is kept, never the error text. */
function looksLikeMissingFunction(err: unknown): boolean {
  const message = err instanceof Error ? err.message : '';
  return /request failed: 404\b/.test(message) || message.includes('PGRST202');
}

/**
 * Best effort, called BEFORE the auth user is deleted (short 3 s timeout: the user is waiting) and once more AFTER it succeeds, from the
 * route AFTER the response was sent (10 s: nobody waits). A save that lands between the first call and the delete would otherwise keep
 * the id; the second call is idempotent and also best effort. A missing function (migration not applied), a timeout or any other
 * failure must never block the deletion the user asked for, so this never throws. The failure is logged WITHOUT the user id, the
 * username or the error text (a database error can echo either); accounts missed this way are covered by the database trigger and by
 * the owner backfill step in docs/ops/anonymise-deleted-player-owner-steps.md. A call that times out client-side may keep running in
 * the database (it is one transaction: all or nothing); that is accepted, the trigger and the backfill cover what it leaves.
 */
async function anonymiseDeletedUserLogs(userId: string, pass: 'before' | 'after' = 'before'): Promise<void> {
  if (!isAnonymiseOnAccountDeleteEnabled()) return;
  try {
    await supabaseFetch('/rest/v1/rpc/anonymise_deleted_user', {
      method: 'POST',
      body: JSON.stringify({ p_user_id: userId }),
      timeoutMs: pass === 'before' ? 3_000 : 10_000,
    });
  } catch (err) {
    log.warn({ errorName: err instanceof Error ? err.name : typeof err }, `anonymising old match logs failed (${pass} the auth delete); continuing with account deletion`);
    if (!warnedAnonymiseUnavailable && looksLikeMissingFunction(err)) {
      warnedAnonymiseUnavailable = true;
      log.warn({}, 'anonymise_deleted_user unavailable (is the migration applied?)');
    }
  }
}

export function registerAccountRoutes(router: Router): void {
  router.delete('/', async (req, res) => {
    const userId = await requireAuth(req, res);
    if (!userId) return;

    // Audit lines carry an event name and an outcome only: never the user id, the username or an error text.
    const audit = (outcome: string, extra: Record<string, unknown> = {}) =>
      log.info({ event: 'account_delete', outcome, ...extra }, 'account_delete');

    const mode = accountDeleteReauthMode();
    if (mode !== 'off') {
      const fresh = isSignInFresh(bearerTokenFromHeader(req.headers?.authorization), Date.now(), accountDeleteReauthMaxAgeMs());
      if (mode === 'enforce') {
        // The throttle applies only when enforcing: observe changes nothing but the log.
        const attempt = takeDeleteAttempt(userId);
        if (!attempt.allowed) {
          res.setHeader('Retry-After', String(Math.max(1, Math.ceil(attempt.retryAfterMs / 1000))));
          audit('rate_limited');
          res.status(429).json({ error: 'Too many attempts. Try again later.' });
          return;
        }
        if (!fresh) {
          audit('reauth_required');
          res.status(403).json({ error: 'reauth_required' });
          return;
        }
      } else if (!fresh) {
        log.warn({ event: 'account_delete_reauth_would_refuse' }, 'account_delete_reauth_would_refuse');
      }
    }

    // A repeat of a deletion this process already completed is a success, not a 404.
    if (wasRecentlyDeleted(userId)) {
      audit('already_deleted');
      res.json({ ok: true, alreadyDeleted: true });
      return;
    }
    if (!beginDeletion(userId)) {
      audit('in_progress');
      res.status(409).json({ error: 'Deletion already in progress.' });
      return;
    }

    const confirm = typeof req.body?.confirm === 'string' ? req.body.confirm.trim().toLowerCase() : '';

    try {
      const profiles = await supabaseFetch<Array<{ username: string }>>(
        `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=username&limit=1`,
      );
      const username = profiles?.[0]?.username;
      if (!username) {
        audit('not_found');
        res.status(404).json({ error: 'Account not found.' });
        return;
      }

      // Typed confirmation, checked here as well as in the UI: this is
      // irreversible and a client is not the place to enforce intent.
      // A guest's handle is a placeholder the app never shows them, so a guest types DELETE instead. Who is a guest comes from the verified
      // token, never from the request.
      const confirmed = confirm === username.trim().toLowerCase()
        || (confirm === 'delete' && await isGuestBearerToken(bearerTokenFromHeader(req.headers?.authorization)));
      if (!confirmed) {
        audit('confirmation_mismatch');
        res.status(400).json({ error: 'Type your username exactly to confirm deletion.' });
        return;
      }

      await anonymiseDeletedUserLogs(userId);

      await supabaseFetch(`/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
        method: 'DELETE',
      });

      markDeleted(userId);
      audit('deleted');
      res.json({ ok: true });

      // Second pass, even if the first failed: catches a save that landed between the first call and the delete. After the
      // response, so the user never waits for it; anonymiseDeletedUserLogs never throws, the catch is belt and braces.
      void anonymiseDeletedUserLogs(userId, 'after').catch(() => undefined);
    } catch (err) {
      audit('failed', { errorName: err instanceof Error ? err.name : typeof err });
      sendServerError(res, err, 'Unable to delete your account.');
    } finally {
      endDeletion(userId);
    }
  });
}

export const accountRouter = Router();
registerAccountRoutes(accountRouter);
