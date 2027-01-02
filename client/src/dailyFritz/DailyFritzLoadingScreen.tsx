import { Button } from '../components/primitives';
import { DailyLoadingScreen } from '../ui/DailyLoadingScreen';
import './dailyFritz.css';

export type DailyFritzLoadingPhase = 'preparing' | 'still-preparing' | 'failed' | 'retrying';

export type DailyFritzLoadingScreenProps = {
  phase: DailyFritzLoadingPhase;
  loadError: string | null;
  onBack: () => void;
  onRetry: () => void;
  retryPending: boolean;
};

/** Daily Fritz's loading screen, plus its slow-server and failed states with Retry. */
export function DailyFritzLoadingScreen({ phase, loadError, onBack, onRetry, retryPending }: DailyFritzLoadingScreenProps) {
  const isFailed = phase === 'failed';
  const isSlow = phase === 'still-preparing';
  const isWaking = isSlow || phase === 'retrying';

  return (
    <DailyLoadingScreen
      daily="fritz"
      onBack={onBack}
      title={isFailed ? 'Couldn’t load Daily Fritz' : isWaking ? 'Still preparing…' : undefined}
      subtitle={isFailed ? loadError ?? 'Please try again.' : isWaking ? 'The game server may be waking up.' : undefined}
      busy={(!isFailed && !isSlow) || retryPending}
      failed={isFailed}
    >
      {isFailed || isSlow ? (
        <div className="df-fritz-loading-actions">
          <Button
            type="button"
            variant="tier-elite"
            size="md"
            className="df-fritz-loading-retry"
            disabled={retryPending}
            onClick={onRetry}
          >
            {retryPending ? 'Retrying…' : 'Retry'}
          </Button>
        </div>
      ) : null}
    </DailyLoadingScreen>
  );
}
