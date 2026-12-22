import { useEffect, useRef } from 'react';
import { Button } from './primitives/Button';
import { Modal } from './primitives/Modal';
import './sharePreviewModal.css';

interface SharePreviewModalProps {
  open: boolean;
  /** The exact string that Share hands to the share sheet or the clipboard. */
  text: string;
  onShare: () => void;
  onCancel: () => void;
}

/** Shows the share text before it leaves the app. Focus starts on Share, Tab wraps among the dialog buttons, Escape cancels, focus returns on close. */
export function SharePreviewModal({ open, text, onShare, onCancel }: SharePreviewModalProps) {
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    bodyRef.current?.querySelector<HTMLElement>('[data-ui="share-preview-confirm"]')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const items = bodyRef.current?.closest('[role="dialog"]')?.querySelectorAll<HTMLElement>('button');
      if (!items?.length) return;
      const edge = items[event.shiftKey ? 0 : items.length - 1];
      if (document.activeElement === edge) {
        event.preventDefault();
        items[event.shiftKey ? items.length - 1 : 0].focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open]);

  return (
    <Modal open={open} onClose={onCancel} title="Share preview" maxWidth={360}>
      <div ref={bodyRef} className="rh-share-preview">
        <p className="rh-share-preview__hint">This is exactly what will be shared.</p>
        <pre className="rh-share-preview__text" data-ui="share-preview-text" data-testid="share-preview-text">{text}</pre>
        <div className="rh-share-preview__actions">
          <Button variant="outline" onClick={onCancel} data-ui="share-preview-cancel">Cancel</Button>
          <Button onClick={onShare} data-ui="share-preview-confirm">Share</Button>
        </div>
      </div>
    </Modal>
  );
}
