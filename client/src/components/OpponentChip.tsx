import type { FritzTier } from '../modules/fritz/fritzConfig.ts';
import './opponent-chip.css';

export type OpponentChipProps = {
  /** The opponent's display name. Only its first character is drawn. */
  name: string;
  /** Set for Fritz: picks the tier colour. Leave unset for a human opponent. */
  tier?: FritzTier;
};

/** One display character for the chip: the first letter or digit of the name, upper-cased, or "?" for an empty name. */
export function opponentChipInitial(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toLocaleUpperCase() : '?';
}

/**
 * A small circular mark beside the opponent's score in the match HUD: the tier colour for Fritz, a neutral initial for a person.
 * Decorative by design: the opponent's name is already in the score pill's label, so this is hidden from assistive tech and adds no
 * announcement.
 */
export function OpponentChip({ name, tier }: OpponentChipProps) {
  const variant = tier ?? 'human';
  return (
    <span className={`rh-opp-chip rh-opp-chip--${variant}`} aria-hidden="true">
      {tier ? 'F' : opponentChipInitial(name)}
    </span>
  );
}
