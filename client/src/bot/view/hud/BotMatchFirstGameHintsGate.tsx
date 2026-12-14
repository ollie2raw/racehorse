import { Component, Suspense, type ReactNode } from 'react';
import { isFirstRegularGamePending } from '../../../home/firstRegularGamePolicy';
import { retryableLazy } from '../../../routes/retryableLazy';
import type { BotMatchScreenViewProps } from '../../botMatchScreenViewTypes';

type Props = Pick<BotMatchScreenViewProps, 'match' | 'layout' | 'hud' | 'board' | 'hand' | 'coach'>;

// The hints (resolver, selector, css) live in this async chunk; only first-game players ever download it.
const LazyHints = retryableLazy(() => import('./BotMatchFirstGameHints'));

/** Hints are optional: a failed chunk or a render error renders nothing, never a broken UI. */
class SilentBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render = () => (this.state.failed ? null : this.props.children);
}

export function BotMatchFirstGameHintsGate(props: Props) {
  // Returning players never load or mount the hint chunk (the hints re-check the flag themselves).
  if (!isFirstRegularGamePending()) return null;
  return (
    <SilentBoundary>
      <Suspense fallback={null}>
        <LazyHints {...props} />
      </Suspense>
    </SilentBoundary>
  );
}
