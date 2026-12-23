import { track } from '../lib/analytics';
import { hasGuestTrial, rememberFunnelReturn } from './guestFunnelStorage';

/**
 * The invitation on a Play vs Fritz result card, for a signed-out visitor who started that practice game from the Daily Fritz
 * hub. Null in every other case (flag off, signed in, no funnel trial), so the card is unchanged for everyone else.
 */
export function resolveGuestTrialInvite(args: {
  enabled: boolean;
  signedIn: boolean;
  onOpenAuth: () => void;
}): { onAction: () => void } | null {
  if (!args.enabled || args.signedIn || !hasGuestTrial()) return null;
  return {
    onAction: () => {
      track('guest_funnel_invite_tapped', { surface: 'daily_fritz' });
      rememberFunnelReturn('dailyFritz');
      args.onOpenAuth();
    },
  };
}
