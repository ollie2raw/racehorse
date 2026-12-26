import { Button } from '../../components/primitives';
import type { WelcomeStep } from '../welcomeStepPolicy';
import './HomeFirstGameCard.css';

export type HomeFirstGameCardProps = {
  onStart: () => void;
  onDismiss: () => void;
};

/** The slim neon line under the Home hero. [region label, kicker, sentence, button]. One shape for every first-game card, so the welcome step takes the same slot and styling. */
type CardCopy = readonly [string, string, string, string];

export const HOW_TO_PLAY_LINK_LABEL = 'or read How to Play first';

/** The slim secondary route to the rules for a player who would rather read first. Rendered only where a guided match is offered. */
export function HowToPlayLink({ onOpen, inline = false }: { onOpen: () => void; inline?: boolean }) {
  return (
    <Button variant="ghost" className={inline ? 'rh-first-game__howto rh-first-game__howto--inline' : 'rh-first-game__howto'} onClick={onOpen}>
      {HOW_TO_PLAY_LINK_LABEL}
    </Button>
  );
}

export function FirstGameCard({
  copy: [region, kicker, text, cta],
  onStart,
  onDismiss,
  onHowToPlay,
}: {
  copy: CardCopy;
  onStart: () => void;
  onDismiss: () => void;
  /** When given, the card also offers "or read How to Play first". */
  onHowToPlay?: () => void;
}) {
  return (
    <div className="rh-first-game" role="region" aria-label={region}>
      <h2 className="rh-first-game__kicker">{kicker}</h2>
      <p className="rh-first-game__text">
        {text}
        {/* Short landscapes have no room for a third target: the link runs on from the sentence there (CSS shows one copy of the two). */}
        {onHowToPlay && <HowToPlayLink inline onOpen={onHowToPlay} />}
      </p>
      <div className="rh-first-game__actions">
        <Button variant="tier-rookie" onClick={onStart}>
          {cta}
        </Button>
        <Button variant="ghost" onClick={onDismiss}>
          Not now
        </Button>
        {onHowToPlay && <HowToPlayLink onOpen={onHowToPlay} />}
      </div>
    </div>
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
    'Your first Daily sets are warm-ups: same deals as everyone. They count toward your streak, not the leaderboard.',
    "Play today's warm-up set",
  ],
  fritz: [W, W, 'A regular game against Fritz.', 'Play Fritz'],
};
