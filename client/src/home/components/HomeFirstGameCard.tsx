import { Button, GlassCard } from '../../components/primitives';
import './HomeFirstGameCard.css';

export type HomeFirstGameCardProps = {
  onStart: () => void;
  onDismiss: () => void;
};

/**
 * Shown on Home to a brand-new player only (see firstGameCardPolicy). The two daily cards ask a
 * newcomer to race the clock against everyone else before they know the rules; this offers the
 * gentler first game, one coached match against Fritz, and gets out of the way for good once it
 * is used or dismissed.
 */
export function HomeFirstGameCard({ onStart, onDismiss }: HomeFirstGameCardProps) {
  return (
    <GlassCard accent="green" className="rh-first-game" role="region" aria-label="New to Racehorse">
      <div className="rh-first-game__copy">
        <p className="rh-first-game__kicker">New here?</p>
        <p className="rh-first-game__text">
          Play one coached game against Fritz. Every move is explained as you go.
        </p>
      </div>
      <div className="rh-first-game__actions">
        <Button variant="tier-rookie" onClick={onStart}>
          Play a guided game
        </Button>
        <Button variant="ghost" size="sm" onClick={onDismiss}>
          Not now
        </Button>
      </div>
    </GlassCard>
  );
}

export type HomeRegularGameCardProps = {
  onStart: () => void;
  onDismiss: () => void;
};

/** After Guided Match: one tap into a regular game against the same Fritz. "Not now" only hides it for this visit. */
export function HomeRegularGameCard({ onStart, onDismiss }: HomeRegularGameCardProps) {
  return (
    <GlassCard accent="green" className="rh-first-game" role="region" aria-label="Ready for a real game">
      <div className="rh-first-game__copy">
        <p className="rh-first-game__kicker">Ready for a real game?</p>
        <p className="rh-first-game__text">Same Fritz you just beat. One tap, no setup.</p>
      </div>
      <div className="rh-first-game__actions">
        <Button variant="tier-rookie" onClick={onStart}>
          Play Fritz
        </Button>
        <Button variant="ghost" size="sm" onClick={onDismiss}>
          Not now
        </Button>
      </div>
    </GlassCard>
  );
}
