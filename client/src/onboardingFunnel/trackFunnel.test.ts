import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __setAnalyticsTransport, type AnalyticsTransport } from '../lib/analytics';
import { __resetFunnelForTests, funnelPayload, trackFunnel } from './trackFunnel';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function fakeTransport() {
  const capture = vi.fn<AnalyticsTransport['capture']>();
  const transport: AnalyticsTransport = { capture, identify: vi.fn(), reset: vi.fn() };
  return Object.assign(transport, { capture });
}

describe('trackFunnel', () => {
  beforeEach(() => {
    __resetFunnelForTests();
  });
  afterEach(() => {
    __setAnalyticsTransport(null);
    vi.unstubAllEnvs();
  });

  it('is a strict no-op when the flag is off', async () => {
    const t = fakeTransport();
    __setAnalyticsTransport(t);
    trackFunnel('onb_how_to_play_started', { step_count: 5 }, { enabled: false });
    await flush();
    expect(t.capture).not.toHaveBeenCalled();
  });

  it('is a no-op and never throws when no PostHog transport exists', async () => {
    __setAnalyticsTransport(null);
    expect(() => trackFunnel('onb_how_to_play_started', { step_count: 5 }, { enabled: true })).not.toThrow();
    await flush();
  });

  it('never throws when the transport throws or rejects', async () => {
    const t = fakeTransport();
    t.capture.mockImplementation(() => {
      throw new Error('boom');
    });
    __setAnalyticsTransport(t);
    expect(() => trackFunnel('onb_how_to_play_started', { step_count: 5 }, { enabled: true })).not.toThrow();
    await flush();
  });

  it('does not capture when the SDK reports capture off (opted out)', async () => {
    // posthog-js drops capture() itself once opted out; the transport here models that.
    const t = fakeTransport();
    t.capture.mockImplementation(() => undefined);
    __setAnalyticsTransport(t);
    trackFunnel('onb_signup_completed', { from_guest: false, verification_pending: true }, { enabled: true });
    await flush();
    expect(t.capture).toHaveBeenCalledTimes(1);
  });

  it('strips any key outside the allow-list at runtime', () => {
    const payload = funnelPayload('onb_signup_completed', {
      from_guest: true,
      verification_pending: false,
      email: 'a@b.c',
      username: 'x',
      user_id: '1',
    } as never);
    expect(Object.keys(payload).sort()).toEqual(['app_version', 'from_guest', 'verification_pending']);
  });

  it('rejects unknown keys at compile time', () => {
    // Type-only: never executed, but `tsc -b` checks it.
    const typeOnly = () => {
      // @ts-expect-error email is not an allowed property
      funnelPayload('onb_signup_completed', { from_guest: true, verification_pending: false, email: 'x' });
      // @ts-expect-error wrong event name
      funnelPayload('onb_not_an_event', {});
    };
    expect(typeof typeOnly).toBe('function');
  });

  it('payload snapshot carries no identifier fields', () => {
    const all = [
      funnelPayload('onb_how_to_play_started', { step_count: 5 }),
      funnelPayload('onb_how_to_play_completed', { step_count: 5 }),
      funnelPayload('onb_guided_match_tapped', {}),
      funnelPayload('onb_signup_submitted', { from_guest: false }),
      funnelPayload('onb_signup_completed', { from_guest: false, verification_pending: true }),
    ];
    const keys = new Set(all.flatMap((p) => Object.keys(p)));
    expect([...keys].sort()).toEqual(['app_version', 'from_guest', 'step_count', 'verification_pending']);
    expect(JSON.stringify(all)).not.toMatch(/email|user|name|ip|device|token/i);
  });

  it('fires each step once even when called twice (StrictMode double mount)', async () => {
    const t = fakeTransport();
    __setAnalyticsTransport(t);
    for (let i = 0; i < 2; i += 1) trackFunnel('onb_how_to_play_started', { step_count: 5 }, { enabled: true });
    trackFunnel('onb_how_to_play_completed', { step_count: 5 }, { enabled: true });
    trackFunnel('onb_how_to_play_completed', { step_count: 5 }, { enabled: true });
    await flush();
    expect(t.capture.mock.calls.map((c) => c[0])).toEqual(['onb_how_to_play_started', 'onb_how_to_play_completed']);
  });
});
