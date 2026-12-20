import { useState, useEffect } from 'react';

export function OfflineBanner({ online }: { online: boolean }) {
  const [dismissed, setDismissed] = useState(false);

  // Reset dismissed state when coming back online so the banner can show again if offline recurs
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- re-enables the banner when connectivity returns so a later drop can show it again
    if (online) setDismissed(false);
  }, [online]);

  if (online || dismissed) return null;

  return (
    <div
      role="alert"
      aria-live="assertive"
      data-ui="offline-banner"
      style={{
        // A compact pill at the bottom: the full-width bar that sat at the top covered the logo and the navigation tabs on every screen.
        position: 'fixed',
        bottom: 'max(var(--rh-safe-bottom, 0px), 8px)',
        left: '50%',
        transform: 'translateX(-50%)',
        width: 'max-content',
        maxWidth: 'calc(100% - 32px)',
        zIndex: 9999,
        background: 'rgba(220, 38, 38, 0.96)',
        color: '#fff',
        padding: '6px 6px 6px 14px',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        fontSize: '0.85rem',
        fontWeight: 600,
        borderRadius: 'var(--radius-control)',
        boxShadow: '0 2px 12px rgba(0,0,0,0.4)',
      }}
    >
      <span>You&apos;re offline — reconnect to continue playing.</span>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label="Dismiss offline notice"
        style={{
          background: 'none',
          border: '1px solid rgba(255,255,255,0.5)',
          color: '#fff',
          borderRadius: 6,
          padding: '2px 10px',
          cursor: 'pointer',
          fontSize: '0.85rem',
          // A 44pt tap target that does not make the pill taller.
          minWidth: 44,
          minHeight: 44,
          margin: '-8px -2px -8px 0',
        }}
      >
        ✕
      </button>
    </div>
  );
}
