import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import {
  FRIEND_CHALLENGE_EXPIRY_MS,
  FRIEND_CHALLENGE_MATCH_SUMMARY,
  friendInviteExpiredMessage,
  makeFriendChallengeInviteId,
  beginInviteAcceptInFlight,
  type FriendChallengeTarget,
  type FriendInvitePayload,
  type SendFriendChallengeResult,
} from './friendChallenge';
import type { PrivateRoomCreateSettings, RoomAckResponse } from './roomTransport';
import {
  createMultiplayerRoomActionsScope,
  type MultiplayerRoomActionsScope,
  type MultiplayerRoomActionsScopeSource,
} from './multiplayerRoomActionsScope';
import { describeJoinError, describeJoinFailure } from './joinErrorCopy';
import { recordJoinLatency } from './mpTelemetry';
import { selectJoinedRoomCode } from './session/sessionStateMachine';
import {
  beginRoomOperation,
  isCurrentRoomOperation,
} from './roomOperationEpoch';

type RoomJoinConfig = {
  username: string;
  userId: string | null;
  authToken: string | null;
};

export type UseMultiplayerRoomActionsParams = MultiplayerRoomActionsScopeSource;

/** Drops `room` from the address bar once a link join was attempted, so a refresh does not replay a dead link. */
function stripRoomParamFromUrl(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('room')) return;
    url.searchParams.delete('room');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // history unavailable: the toast still explains the failure
  }
}

/** A sign-in is stored in this browser (the auth client may not have finished loading it yet). */
const hasStoredSession = (): boolean => {
  try { return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '').some((k) => /^sb-.+-auth-token$/.test(k)); } catch { return false; }
};

export function useMultiplayerRoomActions(inputParams: UseMultiplayerRoomActionsParams) {
  const scopeRef = useRef<MultiplayerRoomActionsScope>(null!);
  useLayoutEffect(() => {
    scopeRef.current = createMultiplayerRoomActionsScope(inputParams);
  });

  const roomJoinConfig = useCallback((): RoomJoinConfig => {
    const scope = scopeRef.current;
    return (
      scope.room.roomIdentityRef.current ?? {
        username: scope.auth.authUsername,
        userId: scope.auth.authUserId,
        authToken: scope.auth.authToken,
      }
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the auth.* deps are read through a ref, not directly — the extra entries are harmless
  }, [
    inputParams.auth.authUsername,
    inputParams.auth.authUserId,
    inputParams.auth.authToken,
    inputParams.roomRuntime.roomIdentityRef,
  ]);

  const onCreatePrivateRoom = useCallback(async (): Promise<{
    ok: boolean;
    roomCode: string | null;
    inviteUrl: string | null;
  }> => {
    const scope = scopeRef.current;
    scope.navigation.setAppMode('home');
    scope.reconnect.preventAutoRejoinRef.current = false;
    scope.joinFlight.autoJoinAttemptedRef.current = false;
    const activeSocket = scope.transport.socketRef.current;
    const joinedRoomCode = selectJoinedRoomCode(scope.session.sessionRef.current);
    if (joinedRoomCode) {
      scope.navigation.setAppMode('multiplayer');
      scope.ui.setRoomCode(joinedRoomCode);
      scope.transport.resolvePendingCreate(joinedRoomCode);
      const code = scope.transport.normalizeRoomCode(joinedRoomCode);
      return {
        ok: Boolean(code),
        roomCode: code || null,
        inviteUrl: code ? scope.transport.getInviteLink(code) : null,
      };
    }
    if (activeSocket?.connected) {
      try {
        const resp = await scope.transport.emitCreateRoom(activeSocket);
        const code = scope.transport.normalizeRoomCode(resp?.roomCode);
        if (code) {
          scope.ui.setRoomCode(code);
          scope.ui.setPlayers(scope.transport.normalizeRoomPlayers(resp.players ?? []));
          scope.navigation.setAppMode('multiplayer');
        }
        return {
          ok: Boolean(code),
          roomCode: code || null,
          inviteUrl: code ? scope.transport.getInviteLink(code) : null,
        };
      } catch (error) {
        const message = describeJoinError(error, { source: 'create' });
        scope.ui.setError(message);
        scope.ui.showToast(message, 3500);
        return { ok: false, roomCode: null, inviteUrl: null };
      }
    }
    scope.joinFlight.pendingCreateOnConnectRef.current = true;
    scope.transport.connectRef.current();
    const roomCode = await new Promise<string | null>((resolve) => {
      let done = false;
      const timer = window.setTimeout(() => {
        if (done) return;
        done = true;
        resolve(null);
      }, 8000);
      scope.joinFlight.pendingCreateResolversRef.current.push((code) => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        resolve(code);
      });
    });
    const code = scope.transport.normalizeRoomCode(roomCode);
    if (!code) return { ok: false, roomCode: null, inviteUrl: null };
    return { ok: true, roomCode: code, inviteUrl: scope.transport.getInviteLink(code) };
  }, []);

  const copyInviteLink = useCallback(async (): Promise<{
    ok: boolean;
    roomCode: string | null;
    inviteUrl: string | null;
  }> => {
    const scope = scopeRef.current;
    let code = scope.transport.normalizeRoomCode(
      selectJoinedRoomCode(scope.session.sessionRef.current) ?? scope.room.roomCode,
    );
    if (!code) {
      const created = await onCreatePrivateRoom();
      code = scope.transport.normalizeRoomCode(created.roomCode ?? scope.room.roomCode);
    }
    if (!code) {
      scope.ui.showToast('Could not prepare an invite link.');
      return { ok: false, roomCode: null, inviteUrl: null };
    }
    const link = scope.transport.getInviteLink(code);
    if (!link) return { ok: false, roomCode: null, inviteUrl: null };
    try {
      await navigator.clipboard.writeText(link);
      scope.ui.showToast('Invite link copied.');
      return { ok: true, roomCode: code, inviteUrl: link };
    } catch {
      scope.ui.showToast('Could not copy invite link.');
      return { ok: false, roomCode: code, inviteUrl: link };
    }
  }, [onCreatePrivateRoom]);

  const createRoom = useCallback(async (settings?: PrivateRoomCreateSettings) => {
    const scope = scopeRef.current;
    scope.ui.setError('');
    scope.ui.setActionError('');
    if (!scope.transport.socket) {
      scope.ui.setError('Not connected to server.');
      return;
    }
    if (scope.joinFlight.createInFlightRef.current) return;
    scope.joinFlight.createInFlightRef.current = true;
    scope.ui.setPendingUiAction('create');
    try {
      await scope.transport.emitCreateRoom(scope.transport.socket, settings);
    } catch (error) {
      scope.ui.showToast(describeJoinError(error, { source: 'create' }), 3500);
    } finally {
      scope.joinFlight.createInFlightRef.current = false;
      scope.ui.setPendingUiAction((prev) => (prev === 'create' ? null : prev));
    }
  }, []);

  const joinRoom = useCallback(async () => {
    const scope = scopeRef.current;
    scope.ui.setError('');
    scope.ui.setActionError('');
    if (!scope.transport.socket) {
      scope.ui.setError('Not connected to server.');
      return;
    }
    if (scope.joinFlight.joinInFlightRef.current) return;
    scope.joinFlight.joinInFlightRef.current = true;
    scope.ui.setPendingUiAction('join');
    const operationToken = beginRoomOperation(scope.roomOperationEpochRef);
    try {
      const joinStartedAt =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      const resp = await scope.transport.emitWithAck<RoomAckResponse>(
        scope.transport.socket,
        'room:join',
        scope.room.roomCode.trim().toUpperCase(),
        roomJoinConfig(),
      );
      if (resp?.ok) {
        const joinEndedAt =
          typeof performance !== 'undefined' ? performance.now() : Date.now();
        recordJoinLatency(joinEndedAt - joinStartedAt, 'join');
      }
      if (!isCurrentRoomOperation(scope.roomOperationEpochRef, operationToken)) {
        return;
      }
      if (!resp?.ok) {
        scope.ui.setError(describeJoinError(resp?.error, { source: 'code' }));
        return;
      }
      scope.ui.setError('');
      scope.ui.setActionError('');
      scope.room.applyJoinedRoomResponse(resp);
      scope.joinFlight.autoJoinAttemptedRef.current = false;
      scope.reconnect.preventAutoRejoinRef.current = false;
    } catch (error) {
      if (!isCurrentRoomOperation(scope.roomOperationEpochRef, operationToken)) {
        return;
      }
      scope.ui.showToast(describeJoinError(error, { source: 'code' }), 3500);
    } finally {
      scope.joinFlight.joinInFlightRef.current = false;
      scope.ui.setPendingUiAction((prev) => (prev === 'join' ? null : prev));
    }
  }, [roomJoinConfig]);

  const ensureSocketConnected = useCallback(async (): Promise<boolean> => {
    const scope = scopeRef.current;
    const activeSocket = scope.transport.socketRef.current;
    if (activeSocket?.connected) return true;
    scope.transport.connectRef.current();
    try {
      await new Promise<void>((resolve, reject) => {
        const timeout = window.setTimeout(() => reject(new Error('Connection timed out')), 15000);
        scope.transport.socketRef.current?.once('connect', () => {
          window.clearTimeout(timeout);
          resolve();
        });
        scope.transport.socketRef.current?.once('connect_error', () => {
          window.clearTimeout(timeout);
          reject(new Error('Connection failed'));
        });
      });
      return Boolean(scope.transport.socketRef.current?.connected);
    } catch {
      return false;
    }
  }, []);

  const sendFriendChallenge = useCallback(
    async (target: FriendChallengeTarget): Promise<SendFriendChallengeResult> => {
      const scope = scopeRef.current;
      if (!target.userId || target.userId.startsWith('demo-')) {
        return { ok: false, error: 'invalid_target' };
      }
      if (!scope.auth.authUserId) {
        return { ok: false, error: 'invalid_target' };
      }
      if (target.userId === scope.auth.authUserId) {
        return { ok: false, error: 'self' };
      }
      if (target.presenceStatus === 'offline') {
        return { ok: false, error: 'offline' };
      }
      if (target.presenceStatus === 'in_game') {
        return { ok: false, error: 'in_game' };
      }
      if (
        scope.ui.outboundChallenge
        && scope.ui.outboundChallenge.friendUserId === target.userId
      ) {
        return { ok: false, error: 'already_pending' };
      }
      if (scope.ui.outboundChallenge) {
        return { ok: false, error: 'already_pending' };
      }

      const connected = await ensureSocketConnected();
      if (!connected || !scope.transport.socketRef.current) {
        return { ok: false, error: 'not_connected' };
      }

      let roomCode = scope.transport.normalizeRoomCode(
        selectJoinedRoomCode(scope.session.sessionRef.current),
      );
      if (!roomCode) {
        try {
          const resp = await scope.transport.emitCreateRoom(scope.transport.socketRef.current);
          roomCode = scope.transport.normalizeRoomCode(resp?.roomCode);
          if (roomCode) {
            scope.ui.setRoomCode(roomCode);
            scope.ui.setPlayers(scope.transport.normalizeRoomPlayers(resp?.players ?? []));
          }
        } catch {
          return { ok: false, error: 'room_failed' };
        }
      }

      const inviteUrl = roomCode ? scope.transport.getInviteLink(roomCode) : '';
      if (!roomCode || !inviteUrl) {
        return { ok: false, error: 'room_failed' };
      }

      const inviteId = makeFriendChallengeInviteId();
      try {
        const deliverResp = await scope.transport.emitWithAck<{
          ok?: boolean;
          error?: string;
          delivered?: boolean;
        }>(scope.transport.socketRef.current, 'friend:invite', {
          inviteId,
          toUserId: target.userId,
          fromUsername: scope.auth.authUsername,
          fromUserId: scope.auth.authUserId,
          roomCode,
          inviteUrl,
          matchSummary: FRIEND_CHALLENGE_MATCH_SUMMARY,
        });
        if (!deliverResp?.ok) {
          if (deliverResp?.error === 'recipient_unreachable') {
            return { ok: false, error: 'unreachable' };
          }
          if (deliverResp?.error === 'room_not_found') {
            return { ok: false, error: 'room_failed' };
          }
          return { ok: false, error: 'unreachable' };
        }
      } catch {
        return { ok: false, error: 'unreachable' };
      }

      const expiresAt = Date.now() + FRIEND_CHALLENGE_EXPIRY_MS;
      scope.ui.setOutboundChallenge({
        inviteId,
        friendUserId: target.userId,
        friendUsername: target.username,
        roomCode,
        matchSummary: FRIEND_CHALLENGE_MATCH_SUMMARY,
        expiresAt,
      });

      scope.navigation.setAppMode('multiplayer');
      scope.ui.setMpSubView('private');
      scope.ui.setRoomCode(roomCode);

      return {
        ok: true,
        inviteId,
        roomCode,
        expiresAt,
      };
    },
    [ensureSocketConnected],
  );

  const declineFriendInvite = useCallback(() => {
    const scope = scopeRef.current;
    const invite = scope.ui.friendInvite;
    if (!invite || !scope.transport.socket?.connected) {
      scope.ui.setFriendInvite(null);
      return;
    }
    if (invite.fromUserId) {
      scope.transport.socket.emit('friend:invite:decline', {
        toUserId: invite.fromUserId,
        roomCode: invite.roomCode,
        inviteId: invite.inviteId,
      });
    }
    scope.ui.setFriendInvite(null);
    scope.ui.showToast('Challenge declined.', 1800);
  }, []);

  const acceptFriendInvite = useCallback(async () => {
    const scope = scopeRef.current;
    if (!scope.transport.socket || !scope.ui.friendInvite) return;
    if (scope.joinFlight.inviteJoinInFlightRef.current) return;
    scope.joinFlight.inviteJoinInFlightRef.current = true;
    const releaseAcceptInFlight = beginInviteAcceptInFlight();
    // Everything after the counter is taken sits inside this try, so no exit can leak it.
    try {
      const invite = scope.ui.friendInvite;
      // The inbound expiry timer skips invites whose Accept is in flight. If this
      // Accept fails after the deadline, close the card and say so, once.
      // Only ever closes THIS invite: a newer one may have replaced it while Accept was pending.
      const closeThisInvite = () =>
        scope.ui.setFriendInvite((current) => (current?.inviteId === invite.inviteId ? null : current));
      const closeIfExpired = (inv: FriendInvitePayload): boolean => {
        if (typeof inv.expiresAt !== 'number' || Date.now() < inv.expiresAt) return false;
        closeThisInvite();
        scope.ui.showToast(friendInviteExpiredMessage(inv.fromUsername), 4000);
        return true;
      };

      if (!scope.transport.socket.connected) {
        try {
          scope.transport.socket.connect();
          await new Promise<void>((resolve, reject) => {
            const timeout = window.setTimeout(() => reject(new Error('Connection timed out')), 15000);
            scope.transport.socket?.once('connect', () => {
              window.clearTimeout(timeout);
              resolve();
            });
            scope.transport.socket?.once('connect_error', () => {
              window.clearTimeout(timeout);
              reject(new Error('Connection failed'));
            });
          });
        } catch {
          if (!closeIfExpired(invite)) {
            scope.ui.showToast('Could not connect to server. Try again.', 2000);
          }
          scope.ui.setPendingUiAction(null);
          return;
        }
      }

      scope.reconnect.preventAutoRejoinRef.current = true;
      scope.ui.setPendingUiAction('join');
      scope.ui.setError('');
      scope.ui.setActionError('');
      const operationToken = beginRoomOperation(scope.roomOperationEpochRef);

      try {
        const resp = await scope.transport.emitWithAck<RoomAckResponse>(
          scope.transport.socket,
          'room:join',
          scope.transport.normalizeRoomCode(invite.roomCode),
          roomJoinConfig(),
        );
        if (!isCurrentRoomOperation(scope.roomOperationEpochRef, operationToken)) return;
        if (!resp?.ok) {
          const failure = describeJoinFailure(resp?.error, {
            source: 'invite',
            inviterName: invite.fromUsername,
          });
          // A stale, full or finished game cannot be joined by pressing Accept
          // again, so close the card instead of leaving a dead button behind.
          // A retryable failure after the deadline is the expiry timer's skipped close.
          if (!failure.retryable) closeThisInvite();
          if (!failure.retryable || !closeIfExpired(invite)) scope.ui.showToast(failure.message, 4500);
          return;
        }
        scope.room.applyJoinedRoomResponse(resp);
        scope.navigation.setAppMode('multiplayer');
        scope.ui.setMpSubView('private');
        scope.joinFlight.autoJoinAttemptedRef.current = false;
        scope.ui.setFriendInvite(null);
      } catch (error) {
        if (!isCurrentRoomOperation(scope.roomOperationEpochRef, operationToken)) return;
        // Transport failure (ack timeout etc.): the invite may still be good, so
        // keep the card and let the player retry.
        if (!closeIfExpired(invite)) {
          scope.ui.showToast(
            describeJoinError(error, { source: 'invite', inviterName: invite.fromUsername }),
            4000,
          );
        }
      } finally {
        scope.reconnect.preventAutoRejoinRef.current = false;
        scope.ui.setPendingUiAction((prev) => (prev === 'join' ? null : prev));
      }
    } finally {
      scope.joinFlight.inviteJoinInFlightRef.current = false;
      releaseAcceptInFlight();
    }
  }, [roomJoinConfig]);

  // The ONE owner of an invite-link join. A link opens on Home; entering multiplayer mode (what tapping Multi does) remounts the
  // connection host and replaces its socket, so the join happens after that hop, on the socket the multiplayer screen made
  // (the route sync keeps `?room=` until the join settles): enter multiplayer mode, join once that socket is connected, and for a
  // stored sign-in wait (bounded) until the account has loaded so the player is seated as themselves, not as a guest.
  useEffect(() => {
    const scope = scopeRef.current;
    if (
      selectJoinedRoomCode(scope.session.sessionRef.current) ||
      scope.joinFlight.autoJoinAttemptedRef.current
    ) {
      return;
    }
    if (scope.joinFlight.inviteJoinInFlightRef.current) return;
    const linkedCode =
      typeof window !== 'undefined'
        ? scope.transport.normalizeRoomCode(new URLSearchParams(window.location.search).get('room'))
        : '';
    if (!linkedCode) return;
    if (scope.navigation.appModeRef.current !== 'multiplayer') {
      scope.navigation.setAppMode('multiplayer');
      return;
    }
    if (!scope.transport.socket?.connected) return;

    const startJoin = () => {
      const live = scopeRef.current;
      if (
        selectJoinedRoomCode(live.session.sessionRef.current) ||
        live.joinFlight.autoJoinAttemptedRef.current ||
        live.joinFlight.inviteJoinInFlightRef.current ||
        !live.transport.socket?.connected
      ) {
        return;
      }
      live.joinFlight.autoJoinAttemptedRef.current = true;
      live.ui.setRoomCode(linkedCode);
      const operationToken = beginRoomOperation(live.roomOperationEpochRef);
      const reportLinkFailure = (raw: unknown): string => {
        const failure = describeJoinFailure(raw, { source: 'link' });
        if (!failure.retryable) stripRoomParamFromUrl();
        live.ui.showToast(failure.message, 4500);
        return failure.message;
      };
      void (async () => {
        try {
          const resp = await live.transport.emitWithAck<RoomAckResponse>(
            live.transport.socket!,
            'room:join',
            linkedCode,
            roomJoinConfig(),
          );
          if (!isCurrentRoomOperation(live.roomOperationEpochRef, operationToken)) {
            return;
          }
          if (!resp?.ok) {
            // The failure is also a toast: it must be visible wherever the player is. A dead link is removed from the URL
            // and forgotten; a hiccup keeps it so a refresh can retry.
            live.ui.setError(reportLinkFailure(resp?.error));
            return;
          }
          stripRoomParamFromUrl();
          live.room.applyJoinedRoomResponse(resp);
          live.navigation.setAppMode('multiplayer');
          live.ui.setMpSubView('private');
        } catch (error) {
          if (!isCurrentRoomOperation(live.roomOperationEpochRef, operationToken)) {
            return;
          }
          reportLinkFailure(error);
        }
      })();
    };

    if (!scope.auth.authUserIdRef.current && hasStoredSession()) {
      const timer = window.setTimeout(startJoin, 5_000); // bounded wait for the stored sign-in to load; then join anyway
      return () => window.clearTimeout(timer);
    }
    startJoin();
  }, [
    inputParams.socket,
    inputParams.socket?.connected,
    inputParams.sessionRuntime.sessionRef,
    inputParams.joinFlightRuntime.autoJoinAttemptedRef,
    inputParams.joinFlightRuntime.inviteJoinInFlightRef,
    inputParams.transport.normalizeRoomCode,
    inputParams.ui.setRoomCode,
    inputParams.transport.emitWithAck,
    inputParams.ui.setError,
    inputParams.applyJoinedRoomResponse,
    inputParams.ui.showToast,
    inputParams.auth.authUserId,
    roomJoinConfig,
  ]);

  const spectateRoom = useCallback(
    async (roomCode: string) => {
      const scope = scopeRef.current;
      const socket = scope.transport.socketRef.current;
      if (!socket) return { ok: false, error: 'no_socket' };

      const connected = await ensureSocketConnected();
      if (!connected) {
        scope.ui.showToast('Could not connect to server. Try again.', 2000);
        return { ok: false, error: 'not_connected' };
      }

      scope.reconnect.preventAutoRejoinRef.current = true;
      scope.ui.setPendingUiAction('join');
      scope.ui.setError('');
      scope.ui.setActionError('');
      const operationToken = beginRoomOperation(scope.roomOperationEpochRef);

      try {
        const resp = await scope.transport.emitWithAck<RoomAckResponse>(
          socket,
          'room:spectate',
          scope.transport.normalizeRoomCode(roomCode),
          roomJoinConfig(),
        );
        if (!resp?.ok) {
          throw new Error(resp?.error ?? 'spectate_failed');
        }
        if (!isCurrentRoomOperation(scope.roomOperationEpochRef, operationToken)) {
          return { ok: false, error: 'stale_response' };
        }
        scope.room.applyJoinedRoomResponse(resp);
        scope.navigation.setAppMode('multiplayer');
        return { ok: true };
      } catch (error) {
        if (!isCurrentRoomOperation(scope.roomOperationEpochRef, operationToken)) {
          return { ok: false, error: 'stale_response' };
        }
        // `error` stays the machine-readable code for callers; only the toast is player copy.
        const code = error instanceof Error ? error.message : 'spectate_failed';
        scope.ui.showToast(describeJoinError(code, { source: 'spectate' }), 4000);
        scope.ui.setPendingUiAction(null);
        return { ok: false, error: code };
      }
    },
    [ensureSocketConnected, roomJoinConfig],
  );

  return {
    onCreatePrivateRoom,
    copyInviteLink,
    createRoom,
    joinRoom,
    acceptFriendInvite,
    declineFriendInvite,
    sendFriendChallenge,
    spectateRoom,
  };
}
