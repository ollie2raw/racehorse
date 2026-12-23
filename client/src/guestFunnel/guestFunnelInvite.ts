import { track } from '../lib/analytics';
import { GUEST_FUNNEL_COPY } from './guestFunnelCopy';
import { hasGuestTrial, rememberFunnelReturn } from './guestFunnelStorage';

/**
 * The invitation on a Play vs Fritz result card, for a signed-out visitor who started that practice game from the Daily Fritz
 * hub. Null in every other case (flag off, signed in, no funnel trial), so the card is unchanged for everyone else.
 */
export function resolveGuestTrialInvite(args: {
  enabled: boolean;
  signedIn: boolean;
  onOpenAuth: () => void;
  /** Modes that are not a plain practice game: no invitation there. */
  excluded?: { unratedPractice?: boolean; journeyChallenge?: unknown; guided?: boolean; authoring?: boolean };
}): { text: string; actionLabel: string; onAction: () => void } | null {
  const x = args.excluded;
  if (x && (x.unratedPractice || x.journeyChallenge || x.guided || x.authoring)) return null;
  if (!args.enabled || args.signedIn || !hasGuestTrial()) return null;
  return {
    text: GUEST_FUNNEL_COPY.inviteText,
    actionLabel: GUEST_FUNNEL_COPY.inviteAction,
    onAction: () => {
      track('guest_funnel_invite_tapped', { surface: 'daily_fritz' });
      rememberFunnelReturn('dailyFritz');
      args.onOpenAuth();
    },
  };
}
