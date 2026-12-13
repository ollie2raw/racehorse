import { useState, useEffect, useCallback, useRef } from 'react';
import {
  FRIEND_CHALLENGE_EXPIRY_MS,
  friendInviteExpiredMessage,
  isInviteAcceptInFlight,
  type FriendInvitePayload,
  type OutboundChallenge,
} from './friendChallenge';
import { registerRawSocketEventHandler } from './socketEventBus';

const EXPIRY_RECHECK_MS = 1000;

export type UseSocialInviteStateParams = {
  playerCount: number;
  showToast: (msg: string, duration?: number) => void;
};

export type UseSocialInviteStateResult = {
  friendInvite: FriendInvitePayload | null;
  setFriendInvite: React.Dispatch<React.SetStateAction<FriendInvitePayload | null>>;
  outboundChallenge: OutboundChallenge | null;
  setOutboundChallenge: React.Dispatch<React.SetStateAction<OutboundChallenge | null>>;
  clearOutboundChallenge: () => void;
};

export function useSocialInviteState(
  params: UseSocialInviteStateParams,
): UseSocialInviteStateResult {
  const { playerCount, showToast } = params;

  const [friendInvite, setFriendInvite] = useState<FriendInvitePayload | null>(null);
  const [outboundChallenge, setOutboundChallenge] = useState<OutboundChallenge | null>(null);

  const clearOutboundChallenge = useCallback(() => setOutboundChallenge(null), []);

  // Timers read the latest toast without being re-armed when it changes.
  const showToastRef = useRef(showToast);
  useEffect(() => {
    showToastRef.current = showToast;
  }, [showToast]);

  // Auto-expire incoming invite at its deadline (60s from arrival), and say so.
  useEffect(() => {
    if (!friendInvite) return;
    const delay =
      typeof friendInvite.expiresAt === 'number'
        ? Math.max(0, friendInvite.expiresAt - Date.now())
        : FRIEND_CHALLENGE_EXPIRY_MS;
    let timer: ReturnType<typeof setTimeout>;
    const expire = () => {
      // An Accept already in flight decides the outcome; closing the card now
      // would toast "expired" over a join that may still succeed. Look again
      // shortly: if that Accept ends without clearing the card (superseded,
      // aborted), the card must still not outlive its deadline.
      if (isInviteAcceptInFlight()) {
        timer = setTimeout(expire, EXPIRY_RECHECK_MS);
        return;
      }
      setFriendInvite((current) => (current?.inviteId === friendInvite.inviteId ? null : current));
      showToastRef.current(friendInviteExpiredMessage(friendInvite.fromUsername), 4000);
    };
    timer = setTimeout(expire, delay);
    return () => clearTimeout(timer);
  }, [friendInvite]);

  // Register socket handlers for friend invite events
  useEffect(() => {
    const unregisterDeclined = registerRawSocketEventHandler(
      'friend:invite:declined',
      (payload) => {
        const data = payload as { inviteId?: string; fromUsername?: string };
        setOutboundChallenge((current) => {
          if (!current) return null;
          if (data.inviteId && current.inviteId !== data.inviteId) return current;
          const name = data.fromUsername ?? current.friendUsername;
          showToast(`${name} declined the challenge.`, 2400);
          return null;
        });
      },
    );

    const unregisterInvited = registerRawSocketEventHandler('friend:invited', (payload) => {
      const data = payload as {
        inviteId?: string;
        fromUsername: string;
        fromUserId?: string | null;
        roomCode: string;
        inviteUrl: string;
        matchSummary?: string;
      };
      setFriendInvite({
        inviteId: String(data.inviteId ?? `${Date.now()}-${data.roomCode}`),
        fromUsername: data.fromUsername,
        fromUserId: data.fromUserId ?? null,
        roomCode: data.roomCode,
        inviteUrl: data.inviteUrl,
        matchSummary: data.matchSummary ?? '7-Tile · First to 60 · Untimed',
        expiresAt: Date.now() + FRIEND_CHALLENGE_EXPIRY_MS,
      });
    });

    return () => {
      unregisterDeclined();
      unregisterInvited();
    };
  }, [showToast]);

  // Clear outbound challenge when room fills (opponent joined)
  useEffect(() => {
    if (playerCount >= 2 && outboundChallenge) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- auto-expires the outbound challenge at its deadline via a timer
      clearOutboundChallenge();
    }
  }, [playerCount, outboundChallenge, clearOutboundChallenge]);

  // Auto-expire outbound challenge at its deadline
  useEffect(() => {
    if (!outboundChallenge) return;
    const delay = Math.max(0, outboundChallenge.expiresAt - Date.now());
    const timer = window.setTimeout(() => {
      showToastRef.current(
        `@${outboundChallenge.friendUsername} didn’t respond. Send the challenge again, or invite someone else.`,
        4000,
      );
      setOutboundChallenge((current) => {
        if (!current || current.inviteId !== outboundChallenge.inviteId) return current;
        return null;
      });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [outboundChallenge]);

  return {
    friendInvite,
    setFriendInvite,
    outboundChallenge,
    setOutboundChallenge,
    clearOutboundChallenge,
  };
}
