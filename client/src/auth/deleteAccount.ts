import { apiDelete } from '../api/client';
import { supportEmailAddress } from '../legal/legalConfig.mjs';
import { wipeDeviceDataAfterAccountDeletion } from './deviceDataWipe';

/**
 * Irreversibly deletes the signed-in account.
 *
 * The confirmation the user typed is sent and re-checked on the server — a
 * client is not the place to enforce intent for something that cannot be
 * undone.
 *
 * Anything short of an explicit `ok` is reported as an error. The caller signs
 * the user out on success, and doing that to an account that still exists is a
 * worse outcome than showing a failure the user can retry.
 */
export async function deleteAccount(confirmation: string): Promise<{ error: string | null }> {
  try {
    const { data, error, status } = await apiDelete<{ ok?: boolean }>('/api/account', {
      confirm: confirmation,
    });
    // "Account not found" on a retry means an earlier attempt already deleted it and only its answer was lost: that is success, not an error
    // (showing one left the player signed in to an account that no longer exists, with no way forward).
    if (status === 404 && /account not found/i.test(error ?? '')) return finish();
    if (error) return { error: explain(error, status) };
    if (!data?.ok) return { error: 'Account deletion did not complete. Nothing was deleted. Try again.' };
    return finish();
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Unable to delete your account.' };
  }
}

/** The account is gone: forget it on this device too. */
function finish(): { error: null } {
  wipeDeviceDataAfterAccountDeletion();
  return { error: null };
}

/** What the player sees when deletion fails: what happened, whether anything changed, and what to do next. */
function explain(error: string, status: number | undefined): string {
  if (status === 400) return error; // the server's own wording about the typed confirmation
  if (status === 401 || status === 403) return 'Your sign-in has expired, so nothing was deleted. Sign in again, then delete your account.';
  if (status === 429) return 'Too many attempts. Wait a few minutes, then try again. Nothing was deleted.';
  const support = supportEmailAddress();
  const help = support ? ` If it keeps failing, write to ${support} and we will delete it for you.` : '';
  if (status === undefined) return `We couldn't reach the server, so nothing was deleted. Check your connection and try again.${help}`;
  return `We couldn't delete your account just now. Nothing was deleted or changed. Try again in a moment.${help}`;
}
