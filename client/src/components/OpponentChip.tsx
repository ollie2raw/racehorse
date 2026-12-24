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
  return name.trim().charAt(0).toUpperCase() || '?';
}

/**
 * A small circular mark beside the opponent's score in the match HUD: the tier colour for Fritz, a neutral initial for a person.
 * Decorative by design: the opponent's name is already in the score pill's label, so this is hidden from assistive tech and adds no
 * announcement.
 */
export function OpponentChip({ name, tier }: OpponentChipProps) {
  return (
    <span className={`rh-opp-chip rh-opp-chip--${tier ?? 'human'}`} aria-hidden="true">
      {tier ? 'F' : opponentChipInitial(name)}
    </span>
  );
}
