import { useState } from 'react';

/** What every account mutation on this page returns. */
export type SettingsMutationResult = { error: string | null; message?: string | null };

export type Status = { error: string | null; message: string | null };

export const IDLE: Status = { error: null, message: null };

/** One section's pending flag and its error/confirmation line. */
export function useSettingsAction() {
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);

  async function run(
    action: (() => Promise<SettingsMutationResult>) | undefined,
    onSuccess?: () => void,
  ) {
    if (!action || pending) return;
    setPending(true);
    setStatus(IDLE);
    try {
      const result = await action();
      if (result.error) setStatus({ error: result.error, message: null });
      else {
        setStatus({ error: null, message: result.message ?? 'Saved.' });
        onSuccess?.();
      }
    } catch (err) {
      setStatus({
        error: err instanceof Error ? err.message : 'Something went wrong. Try again.',
        message: null,
      });
    } finally {
      setPending(false);
    }
  }

  return { pending, status, setStatus, run };
}
