import { describe, expect, it } from 'vitest';
import { scrubSensitiveFields, scrubSentryEventSensitiveData } from './sentryScrubbers';

describe('scrubSensitiveFields', () => {
  it('redacts access_token and accessToken while preserving other fields', () => {
    const scrubbed = scrubSensitiveFields({
      attempt_id: 'attempt-1',
      access_token: 'secret-jwt',
      admin_key: 'admin-secret',
      nested: { accessToken: 'nested-secret', adminKey: 'nested-admin', gameNumber: 1 },
    }) as Record<string, unknown>;

    expect(scrubbed.attempt_id).toBe('attempt-1');
    expect(scrubbed.access_token).toBe('[Filtered]');
    expect(scrubbed.admin_key).toBe('[Filtered]');
    expect(scrubbed.nested).toEqual({ accessToken: '[Filtered]', adminKey: '[Filtered]', gameNumber: 1 });
  });

  it('scrubs JSON string request bodies', () => {
    const raw = JSON.stringify({
      verified_match_id: 'match-1',
      access_token: 'secret-jwt',
    });
    const scrubbed = JSON.parse(String(scrubSensitiveFields(raw))) as Record<string, unknown>;
    expect(scrubbed.verified_match_id).toBe('match-1');
    expect(scrubbed.access_token).toBe('[Filtered]');
  });

  it('redacts password, refresh_token/refreshToken, and email (CC-5)', () => {
    const scrubbed = scrubSensitiveFields({
      username: 'racer',
      password: 'hunter2',
      email: 'racer@example.com',
      refresh_token: 'rt-abc',
      session: { refreshToken: 'rt-nested', expiresIn: 3600 },
      email_confirmed: true,
      password_set_at: '2026-01-01',
    }) as Record<string, unknown>;

    expect(scrubbed.username).toBe('racer');
    expect(scrubbed.password).toBe('[Filtered]');
    expect(scrubbed.email).toBe('[Filtered]');
    expect(scrubbed.refresh_token).toBe('[Filtered]');
    expect(scrubbed.session).toEqual({ refreshToken: '[Filtered]', expiresIn: 3600 });
    // exact-match only — adjacent fields with the token substring are untouched
    expect(scrubbed.email_confirmed).toBe(true);
    expect(scrubbed.password_set_at).toBe('2026-01-01');
  });

  it('leaves non-token payloads unchanged', () => {
    const payload = {
      attempt_id: 'attempt-1',
      checkpoint: { checkpointRevision: 4, currentHandIndex: 2 },
      error: 'validation failed',
    };
    expect(scrubSensitiveFields(payload)).toEqual(payload);
  });
});

describe('scrubSentryEventSensitiveData', () => {
  it('scrubs request data and Authorization headers without dropping the event', () => {
    const event = scrubSentryEventSensitiveData({
      message: 'checkpoint failed',
      request: {
        url: 'https://racehorse.onrender.com/api/daily-fritz/checkpoint',
        method: 'POST',
        headers: {
          Authorization: 'Bearer secret-jwt',
          'content-type': 'application/json',
        },
        data: {
          attempt_id: 'attempt-1',
          access_token: 'secret-jwt',
        },
      },
    });

    expect(event.message).toBe('checkpoint failed');
    expect(event.request?.url).toContain('/api/daily-fritz/checkpoint');
    expect(event.request?.headers?.Authorization).toBe('[Filtered]');
    expect(event.request?.headers?.['content-type']).toBe('application/json');
    expect((event.request?.data as Record<string, unknown>).attempt_id).toBe('attempt-1');
    expect((event.request?.data as Record<string, unknown>).access_token).toBe('[Filtered]');
  });

  it('scrubs admin secrets from headers and query strings', () => {
    const event = scrubSentryEventSensitiveData({
      message: 'health failed',
      request: {
        url: 'https://racehorse.onrender.com/api/daily-fritz/health',
        method: 'GET',
        query_string: 'run_date=2026-08-19&admin_key=super-secret',
        headers: {
          'x-admin-secret': 'super-secret',
          'x-admin-confirm': '1.abc',
        },
      },
    });

    expect(event.request?.headers?.['x-admin-secret']).toBe('[Filtered]');
    expect(event.request?.headers?.['x-admin-confirm']).toBe('[Filtered]');
    expect(event.request?.query_string).toBe('run_date=2026-08-19&admin_key=[Filtered]');
  });
});
