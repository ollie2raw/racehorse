import type { PresenceStatus } from '../social/socialApi';

export const FRIEND_CHALLENGE_MATCH_SUMMARY = '7-Tile · First to 60 · Untimed';
export const FRIEND_CHALLENGE_EXPIRY_MS = 60_000;

export type FriendChallengeState =
  | 'idle'
  | 'creating'
  | 'pending'
  | 'accepted'
  | 'declined'
  | 'expired'
  | 'error';

export type FriendChallengeTarget = {
  userId: string;
  username: string;
  presenceStatus: PresenceStatus;
};

export type OutboundChallenge = {
  inviteId: string;
  friendUserId: string;
  friendUsername: string;
  roomCode: string;
  matchSummary: string;
  expiresAt: number;
};

export type FriendInvitePayload = {
  inviteId: string;
  fromUsername: string;
  fromUserId: string | null;
  roomCode: string;
  inviteUrl: string;
  matchSummary: string;
  /** Epoch ms when the invite stops being valid; set locally on arrival. */
  expiresAt?: number;
};

export type FriendInviteDeclinedPayload = {
  inviteId?: string;
  fromUsername?: string;
  roomCode?: string;
};

export type SendFriendChallengeResult =
  | {
      ok: true;
      inviteId: string;
      roomCode: string;
      expiresAt: number;
    }
  | {
      ok: false;
      error:
        | 'offline'
        | 'in_game'
        | 'self'
        | 'invalid_target'
        | 'not_connected'
        | 'room_failed'
        | 'already_pending'
        | 'unreachable';
    };

export function makeFriendChallengeInviteId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function challengeButtonLabel(
  state: FriendChallengeState,
  options?: { unreachable?: boolean },
): string {
  if (options?.unreachable) return 'Unavailable';
  switch (state) {
    case 'creating':
      return 'Creating…';
    case 'pending':
      return 'Invited';
    case 'accepted':
      return 'Joining…';
    case 'declined':
    case 'expired':
    case 'error':
    case 'idle':
    default:
      return 'Challenge';
  }
}

export function isChallengeButtonDisabled(
  state: FriendChallengeState,
  presenceStatus: PresenceStatus,
  options?: { unreachable?: boolean; reachabilityKnown?: boolean },
): boolean {
  if (presenceStatus === 'offline' || presenceStatus === 'in_game') return true;
  if (options?.unreachable) return true;
  if (options?.reachabilityKnown === false) return true;
  return state === 'creating' || state === 'pending' || state === 'accepted';
}

type SendFailureCode = Extract<SendFriendChallengeResult, { ok: false }>['error'];

/**
 * Player-facing message for a challenge that could not be sent. Shared by the
 * friends list toast path and the private lobby picker so both say the same
 * thing, and each message names the next step.
 */
export function friendChallengeErrorMessage(error: SendFailureCode, username?: string): string {
  const name = username ? `@${username}` : 'This friend';
  return (
    {
      offline: `${name} is offline. Challenge them when they are back online.`,
      in_game: `${name} is in a match. Try again when they have finished.`,
      unreachable:
        'Couldn’t send challenge — friend is not reachable right now. Try again in a moment, or share your invite link.',
      not_connected: 'Connecting to server… Try the challenge again in a moment.',
      room_failed: 'Could not create a private lobby. Try again in a moment.',
      already_pending: 'Finish your current challenge first, or wait for it to expire.',
    } as Partial<Record<SendFailureCode, string>>
  )[error] ?? 'Unable to challenge this player.';
}

export const FRIEND_CHALLENGE_GENERIC_FAILURE =
  'Couldn’t send challenge. Try again, or share your invite link.';

let inviteAcceptsInFlight = 0;

/** True while an Accept press is waiting on the server; the expiry timer must not close the card then. */
export function isInviteAcceptInFlight(): boolean {
  return inviteAcceptsInFlight > 0;
}

/**
 * Marks one Accept as pending and returns its release. Counted rather than boolean so a
 * second (remounted) instance finishing cannot clear the flag under a first still waiting,
 * and the release is idempotent so a double release cannot steal another accept's slot.
 */
export function beginInviteAcceptInFlight(): () => void {
  inviteAcceptsInFlight += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    inviteAcceptsInFlight = Math.max(0, inviteAcceptsInFlight - 1);
  };
}

/** Force-clears the guard (test isolation). */
export function clearInviteAcceptInFlight(): void {
  inviteAcceptsInFlight = 0;
}

export function friendInviteExpiredMessage(fromUsername: string): string {
  return `The challenge from @${fromUsername} has expired. Ask them to send a new one.`;
}
