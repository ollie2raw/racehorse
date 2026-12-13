import { isChunkLoadFailure, reloadApp } from '../debug/moduleImportRecovery';

interface Props {
  error: Error;
  onReset: () => void;
}

export function DefaultErrorFallback({ error, onReset }: Props) {
  const chunkFailure = isChunkLoadFailure(error);
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100vh',
        background: 'var(--bg-obsidian)',
        color: 'var(--text-primary)',
        fontFamily: 'var(--font-display, sans-serif)',
        gap: '16px',
        padding: '32px',
        textAlign: 'center',
      }}
    >
      <div style={{ fontSize: '32px' }}>⚠</div>
      <h2 style={{ fontSize: '20px', fontWeight: 700, margin: 0 }}>
        {chunkFailure ? "This screen didn't load" : 'Something went wrong'}
      </h2>
      <p style={{ color: 'var(--text-muted)', fontSize: '14px', maxWidth: '360px', margin: 0 }}>
        {chunkFailure
          ? 'Part of the app could not be downloaded. Check your connection and retry, or reload the app to get the latest version.'
          : 'An unexpected error occurred. Your progress has been saved.'}
      </p>
      {import.meta.env.DEV && (
        <pre
          style={{
            fontSize: '11px',
            color: 'var(--accent-red)',
            background: 'var(--bg-card)',
            padding: '12px',
            borderRadius: '6px',
            maxWidth: '480px',
            overflow: 'auto',
            textAlign: 'left',
          }}
        >
          {error.message}
        </pre>
      )}
      <button
        onClick={onReset}
        style={{
          background: 'var(--tier-elite)',
          color: 'var(--text-on-elite)',
          border: 'none',
          borderRadius: '6px',
          padding: '10px 24px',
          fontSize: '14px',
          fontWeight: 700,
          cursor: 'pointer',
        }}
      >
        {chunkFailure ? 'Retry' : 'Try again'}
      </button>
      {chunkFailure && (
        <button
          onClick={() => reloadApp()}
          style={{
            background: 'none',
            border: '1px solid var(--text-muted)',
            borderRadius: '6px',
            padding: '8px 20px',
            color: 'var(--text-primary)',
            fontSize: '14px',
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          Reload app
        </button>
      )}
      <button
        onClick={() => {
          window.location.href = '/';
        }}
        style={{
          background: 'none',
          border: 'none',
          color: 'var(--text-muted)',
          fontSize: '13px',
          cursor: 'pointer',
          textDecoration: 'underline',
        }}
      >
        Return to home
      </button>
    </div>
  );
}
