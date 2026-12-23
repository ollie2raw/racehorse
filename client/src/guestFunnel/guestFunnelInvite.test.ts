// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveGuestTrialInvite } from './guestFunnelInvite';
import { rememberGuestTrial, takeFunnelReturn } from './guestFunnelStorage';

const track = vi.hoisted(() => vi.fn());
vi.mock('../lib/analytics', () => ({ track }));

beforeEach(() => { localStorage.clear(); track.mockReset(); });

describe('resolveGuestTrialInvite', () => {
  const open = vi.fn();
  it('is null with the flag off, even with a trial marker', () => {
    rememberGuestTrial();
    expect(resolveGuestTrialInvite({ enabled: false, signedIn: false, onOpenAuth: open })).toBeNull();
  });
  it('is null for a signed-in player, and null without a trial started from the funnel', () => {
    rememberGuestTrial();
    expect(resolveGuestTrialInvite({ enabled: true, signedIn: true, onOpenAuth: open })).toBeNull();
    localStorage.clear();
    expect(resolveGuestTrialInvite({ enabled: true, signedIn: false, onOpenAuth: open })).toBeNull();
  });
  it('on a funnel trial, the action remembers the return, records the tap and opens sign-up', () => {
    rememberGuestTrial();
    const onOpenAuth = vi.fn();
    const invite = resolveGuestTrialInvite({ enabled: true, signedIn: false, onOpenAuth });
    expect(invite).not.toBeNull();
    expect(invite!.text).toMatch(/isn't linked to an account/);
    invite!.onAction();
    expect(onOpenAuth).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith('guest_funnel_invite_tapped', { surface: 'daily_fritz' });
    expect(takeFunnelReturn()).toBe('dailyFritz');
  });
});
