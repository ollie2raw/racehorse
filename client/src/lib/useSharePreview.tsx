import { useState } from 'react';
import { SharePreviewModal } from '../components/SharePreviewModal';

type SharePayload = { text: string; title?: string };

/**
 * Puts a preview in front of a share. `request(payload)` shows the exact payload text when `enabled`; Share hands that same payload to `share`
 * and closes the preview (whatever the outcome: a native cancel is a dismissal, so nothing is copied and nothing is toasted), Cancel and Escape
 * share nothing. When not `enabled` it shares at once, so the flag-off behaviour is unchanged.
 */
export function useSharePreview({ enabled, share }: { enabled: boolean; share: (payload: SharePayload) => unknown }) {
  const [pending, setPending] = useState<SharePayload | null>(null);
  const request = (payload: SharePayload) => (enabled ? setPending(payload) : void share(payload));
  const element = pending ? (
    <SharePreviewModal
      open
      text={pending.text}
      onShare={() => {
        setPending(null);
        void share(pending);
      }}
      onCancel={() => setPending(null)}
    />
  ) : null;
  return { request, element };
}
