'use no memo';
import { useState } from 'react';
import { Button } from '../components/primitives/Button';
import { Modal } from '../components/primitives/Modal';
import '../components/sharePreviewModal.css';

type SharePayload = { text: string; title?: string };

/**
 * Puts a preview in front of a share. `request(payload)` shows the exact payload text when `enabled`; Share hands that same payload to `share`
 * and closes the preview (a native cancel is a dismissal: nothing is copied, nothing is toasted), Cancel and Escape share nothing, and focus
 * returns to the button that opened it. When not `enabled` it shares at once. Built on the Modal primitive (Tab is not trapped beyond it).
 */
export function useSharePreview({ enabled, share }: { enabled: boolean; share: (payload: SharePayload) => unknown }) {
  const [open, setOpen] = useState<{ payload: SharePayload; opener: Element | null } | null>(null);
  const request = (payload: SharePayload) => (enabled ? setOpen({ payload, opener: document.activeElement }) : void share(payload));
  const close = () => {
    setOpen(null);
    (open?.opener as HTMLElement | null)?.focus();
  };
  const element = open && (
    <Modal open onClose={close} title="Share preview" maxWidth={360}>
      <pre className="rh-share-preview" data-testid="share-preview-text">{open.payload.text}</pre>
      <div className="rh-share-preview-actions">
        <Button variant="outline" onClick={close}>Cancel</Button>
        <Button autoFocus onClick={() => { close(); void share(open.payload); }}>Share</Button>
      </div>
    </Modal>
  );
  return { request, element };
}
