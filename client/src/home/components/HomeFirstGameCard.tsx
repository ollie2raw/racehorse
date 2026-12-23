import { Button, GlassCard } from '../../components/primitives';
import type { WelcomeStep } from '../welcomeStepPolicy';
import './HomeFirstGameCard.css';

export type HomeFirstGameCardProps = {
  onStart: () => void;
  onDismiss: () => void;
};

/** [region label, kicker, sentence, button]. One shape for every first-game card, so the welcome step takes the same slot and styling. */
type CardCopy = readonly [string, string, string, string];

export function FirstGameCard({ copy: [region, kicker, text, cta], onStart, onDismiss }: { copy: CardCopy; onStart: () => void; onDismiss: () => void }) {
  return (
    <GlassCard accent="green" className="rh-first-game" role="region" aria-label={region}>
      <div className="rh-first-game__copy">
        <h2 className="rh-first-game__kicker">{kicker}</h2>
        <p className="rh-first-game__text">{text}</p>
      </div>
      <div className="rh-first-game__actions">
        <Button variant="tier-rookie" onClick={onStart}>
          {cta}
        </Button>
        <Button variant="ghost" size="sm" onClick={onDismiss}>
          Not now
        </Button>
      </div>
    </GlassCard>
  );
}

export const GUIDED_COPY: CardCopy = ['New to Racehorse', 'New here?', 'Play one coached game against Fritz. Every move is explained as you go.', 'Play a guided game'];
export const REGULAR_COPY: CardCopy = ['Ready for a real game', 'Ready for a real game?', 'Same Fritz you just beat. One tap, no setup.', 'Play Fritz'];
const W = 'Welcome to Racehorse';
export const WELCOME_COPY: Record<WelcomeStep, CardCopy> = {
  guided: [W, W, 'One coached game against Fritz. Every move is explained.', 'Play your guided first match'],
  daily: [
    W,
    W,
    'Your first Daily sets are warm-ups on Standard Fritz: same deals as everyone, they count toward your streak, not the leaderboard.',
    "Play today's warm-up set",
  ],
  fritz: [W, W, 'A regular game against Fritz.', 'Play Fritz'],
};
