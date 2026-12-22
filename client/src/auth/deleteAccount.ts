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
    if (error) return { error: explain(error, status) };
    if (!data?.ok) return { error: 'Account deletion did not complete, and we can\'t confirm whether your account was deleted. Try again.' };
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

/**
 * What the player sees when deletion fails. Only claim "nothing was deleted" where the server refused BEFORE it touched the account (a wrong typed
 * confirmation, too many attempts, no profile). A lost connection, a timeout or a server error can happen after the account was already deleted, so
 * those say that we cannot confirm, and how the player can find out.
 *
 * Deliberately NOT treated as success: a 404 "Account not found." (the server answers it for a signed-in account that has no profile row, before it deletes
 * anything), or a 401 on a retry. Signing the player out and wiping the device on an ambiguous answer could do it to an account that still exists.
 */
function explain(error: string, status: number | undefined): string {
  const support = supportEmailAddress();
  const help = support ? ` If it keeps failing, write to ${support} and we will delete it for you.` : '';
  if (status === 400) return error; // the server's own wording about the typed confirmation (nothing was deleted)
  if (status === 429) return 'Too many attempts. Wait a few minutes, then try again. Nothing was deleted.';
  if (status === 404) return `We couldn't find a profile for your account, so nothing was deleted.${help || ' Please contact support.'}`;
  if (status === 401 || status === 403) {
    return 'Your sign-in is no longer valid. If your account was deleted a moment ago this is expected. Otherwise sign out, sign in again and retry. To check, sign out and try to sign in: if sign-in fails, the account is gone.';
  }
  if (status === undefined) return `We couldn't reach the server, so we can't confirm whether your account was deleted. Check your connection and try again.${help}`;
  return `Something went wrong on our side and we can't confirm whether your account was deleted. Try again in a moment.${help}`;
}
