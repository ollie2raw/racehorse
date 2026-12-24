import { describe, expect, it } from 'vitest';
import { GuestIdentityError, identityKindOf, isAccountUserId, requireAccountUserId } from './identityKind';
import { getRoomRoster, setRoomRoster } from '../multiplayer/roomSession';
import { isGuestSeatIdentity } from '../multiplayer/guestReconnectCapability';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';

describe('identity kind', () => {
  it('classifies an account id and everything else as guest', () => {
    expect(identityKindOf(ACCOUNT)).toBe('account');
    for (const v of [null, undefined, '', 'guest_ab12cd', 'dev-user-1', ' ' + ACCOUNT, ACCOUNT + 'x', 'seat-1', 42, {}]) {
      expect(identityKindOf(v as never)).toBe('guest');
    }
  });

  it('requireAccountUserId returns the id for an account and throws for a guest', () => {
    expect(requireAccountUserId(ACCOUNT, 'test')).toBe(ACCOUNT);
    expect(() => requireAccountUserId('guest_ab12cd', 'rating write')).toThrow(GuestIdentityError);
    expect(() => requireAccountUserId(null, 'rating write')).toThrow(/rating write/);
  });

  it('isAccountUserId is a type guard that agrees with identityKindOf', () => {
    expect(isAccountUserId(ACCOUNT)).toBe(true);
    expect(isAccountUserId('x')).toBe(false);
  });

  it('the older guest-seat predicate gives the same answer as the shared kind', () => {
    for (const v of [null, '', 'guest_1', ACCOUNT]) expect(isGuestSeatIdentity(v)).toBe(identityKindOf(v) === 'guest');
  });

  it('every roster entry carries an identity kind derived from its user id, whatever the caller passed', () => {
    setRoomRoster('KIND1', [
      { id: 'seat-1', socketId: 's1', username: 'A', userId: ACCOUNT },
      { id: 'seat-2', socketId: 's2', username: 'B', userId: null },
      // a caller that claims a kind that does not match its id is overruled
      { id: 'seat-3', socketId: 's3', username: 'C', userId: 'guest_x', identityKind: 'account' },
    ]);
    expect(getRoomRoster('KIND1').map((p) => p.identityKind)).toEqual(['account', 'guest', 'guest']);
  });
});

describe('identity kind stays server-side', () => {
  it('is not serialised into roster payloads sent to clients', () => {
    setRoomRoster('KIND2', [{ id: 'seat-1', socketId: 's1', username: 'A', userId: ACCOUNT }]);
    expect(JSON.stringify(getRoomRoster('KIND2'))).not.toContain('identityKind');
    expect(getRoomRoster('KIND2')[0].identityKind).toBe('account');
  });
});
