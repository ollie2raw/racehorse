import * as Sentry from '@sentry/react';
import { Component, Suspense, lazy, useEffect, useState } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { logger } from '../utils/logger';
import { recoverFromChunkLoadFailure } from '../debug/moduleImportRecovery';
import { resetFailedLazyImports } from '../routes/retryableLazy';

// The full failure panel is a separate chunk so it stays off the entry path.
const loadPanel = () =>
  lazy(() => import('./DefaultErrorFallback').then((m) => ({ default: m.DefaultErrorFallback })));
let Panel = loadPanel();

/** Shown only if the panel chunk itself cannot load (offline, stale deploy): no imports, no chunk. */
const PanelUnavailable = () => (
  <div role="alert" style={{ padding: 32, textAlign: 'center', color: '#fff', background: '#05070d', height: '100vh' }}>
    <p>This screen didn&apos;t load.</p>
    {/* Reload in place: href '/' alone would drop a deep link or ?room= invite. */}
    <a
      href="/"
      style={{ color: 'inherit' }}
      onClick={(e) => {
        e.preventDefault();
        window.location.reload();
      }}
    >
      Reload
    </a>
  </div>
);

/** A panel chunk that stalls (neither loads nor fails) must not leave a blank screen forever. */
function PanelLoading() {
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setStalled(true), 4000);
    return () => window.clearTimeout(id);
  }, []);
  return stalled ? <PanelUnavailable /> : null;
}

class PanelGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    Panel = loadPanel(); // a rejected lazy stays rejected; re-arm for the next error
  }
  render() {
    return this.state.failed ? <PanelUnavailable /> : this.props.children;
  }
}

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  onError?: (error: Error, info: ErrorInfo) => void;
  context?: string;
  resetHandler?: () => void;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    const label = this.props.context ?? 'unknown';

    // A lazy chunk that will not load after a deploy breaks this subtree and
    // nothing else can fix it from here. One reload fetches a fresh entry
    // HTML. Runs before logging so a recovered load is not also an alert.
    if (recoverFromChunkLoadFailure(error) === 'reloaded') return;

    logger.error('ErrorBoundary.tsx', error, { label, componentStack: info.componentStack });
    Sentry.captureException(error, { extra: { label, componentStack: info.componentStack } });
    this.props.onError?.(error, info);
  }

  // Re-arms any lazy import that failed first: a rejected React.lazy stays
  // rejected, so without this "Try again" would re-throw the same error.
  reset = () => {
    resetFailedLazyImports();
    this.setState({ error: null });
  };

  render() {
    if (this.state.error) {
      if (this.props.fallback) {
        return this.props.fallback;
      }
      return (
        <PanelGuard>
          <Suspense fallback={<PanelLoading />}>
            <Panel
              error={this.state.error}
              onReset={
                this.props.resetHandler
                  ? () => {
                      resetFailedLazyImports();
                      this.props.resetHandler?.();
                    }
                  : this.reset
              }
            />
          </Suspense>
        </PanelGuard>
      );
    }
    return this.props.children;
  }
}
