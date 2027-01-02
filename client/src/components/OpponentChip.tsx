import type { FritzTier } from '../modules/fritz/fritzConfig.ts';
import './opponent-chip.css';
import { AvatarArt } from '../avatars/AvatarArt';

export type OpponentChipProps = {
  /** The opponent's display name. Only its first character is drawn. */
  name: string;
  /** Fritz's tier picks the colour; 'human' (the default) is the neutral mark. */
  tier?: FritzTier | 'human';
  /** A human opponent's account id. Never set for Fritz. */
  userId?: string | null;
};

/** The first letter or digit of the name (whole code point, so an emoji or a non-Latin letter is never split), upper-cased, else "?". */
export function opponentChipInitial(name: string): string {
  return (name.match(/[\p{L}\p{N}]/u)?.[0] ?? '?').toUpperCase();
}

/**
 * A small circular mark beside the opponent's score in the match HUD: the tier colour for Fritz, a neutral initial for a person.
 * Decorative by design: the opponent's name is already in the score pill's label, so this is hidden from assistive tech and adds no
 * announcement.
 */
export function OpponentChip({ name, tier, userId }: OpponentChipProps) {
  return (
    <span className={`rh-opp-chip rh-opp-chip--${tier ?? 'human'}`} aria-hidden="true">
      <AvatarArt userId={userId}>{opponentChipInitial(name)}</AvatarArt>
    </span>
  );
}
