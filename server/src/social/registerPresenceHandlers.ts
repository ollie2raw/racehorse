import { childLogger } from '../logger';
import type { Server, Socket } from 'socket.io';
import type { AckFn, RoomJoinConfig } from '../multiplayer/roomSession';
import { supabaseFetch } from '../supabaseUtils';
import { authUnavailableAckPayload, isAuthUnavailableError } from '../multiplayer/authUnavailableAck';
import { NEUTRAL_PLAYER_LABEL } from '../multiplayer/profileDisplayName';
import { addSocket, isOnline, removeSocket } from './presenceRegistry';
import { getFriendIds } from './socialAuth';
import { InMemoryRateLimiter } from '../rateLimit';

const log = childLogger('presence');

/** Most ids one presence:online request will look at; the rest are ignored. */
export const PRESENCE_ONLINE_MAX_IDS = 200;

/**
 * Presence lookups are answered only to a signed-in socket, only for that account's accepted friends, and at a bounded rate, so the
 * event cannot be used to ask whether an arbitrary account is online or to sweep a list of ids. PRESENCE_ONLINE_FRIENDS_ONLY=false
 * (exactly) restores the old unscoped answer; the rate limit stays either way.
 */
const PRESENCE_ONLINE_RATE_WINDOW_MS = 60_000;
function presenceOnlineRateMax(): number {
  const raw = Number(process.env.LIMIT_PRESENCE_ONLINE_MAX);
  return Number.isInteger(raw) && raw >= 1 ? raw : 30;
}
let presenceOnlineLimiter = new InMemoryRateLimiter({ windowMs: PRESENCE_ONLINE_RATE_WINDOW_MS, max: 30 });
export function resetPresenceOnlineLimiterForTests(): void {
  presenceOnlineLimiter = new InMemoryRateLimiter({ windowMs: PRESENCE_ONLINE_RATE_WINDOW_MS, max: 30 });
}

/** Account ids are UUIDs; local, legacy and guest-style sockets carry short plain ids, so accept a tight safe shape. */
const PRESENCE_ID_SHAPE = /^[A-Za-z0-9_-]{1,64}$/;

export type PresenceHandlerDeps = {
  io: Server;
  socketsByUserId: Map<string, Set<string>>;
  resolveSocketIdentity: (config: RoomJoinConfig) => Promise<{ username: string; userId: string | null }>;
  normalizeUserId: (value: unknown) => string | null;
  isUuidLike: (value: string | null | undefined) => boolean;
};

// Emit presence:update to all sockets of friends who are currently connected.
export function emitPresenceUpdateToFriends(
  deps: Pick<PresenceHandlerDeps, 'io' | 'socketsByUserId'>,
  userId: string,
  status: string,
): void {
  void (async () => {
    try {
      const enc = encodeURIComponent(userId);
      const rows = await supabaseFetch<Array<{ user_id: string; friend_user_id: string }>>(
        `/rest/v1/friends?or=(user_id.eq.${enc},friend_user_id.eq.${enc})` +
          `&status=eq.accepted&select=user_id,friend_user_id`,
      );
      for (const r of rows) {
        const friendId = r.user_id === userId ? r.friend_user_id : r.user_id;
        const friendSockets = deps.socketsByUserId.get(friendId);
        if (!friendSockets?.size) continue;
        for (const socketId of friendSockets) {
          deps.io.to(socketId).emit('presence:update', { userId, status });
        }
      }
    } catch {
      /* non-critical */
    }
  })();
}

/**
 * Detach this socket from its user. Returns true only when it was that user's
 * last socket — the one case where they actually went offline.
 */
export function createRemoveSocketPresence(
  socket: Socket,
  _socketsByUserId: Map<string, Set<string>>,
  normalizeUserId: PresenceHandlerDeps['normalizeUserId'],
): () => boolean {
  return () => {
    const userId = normalizeUserId(socket.data?.userId);
    if (!userId) return false;
    return removeSocket(userId, socket.id);
  };
}

export function registerPresenceHandlers(
  socket: Socket,
  deps: PresenceHandlerDeps,
): {
  removeSocketPresence: () => boolean;
  handlePresenceDisconnect: () => void;
} {
  const removeSocketPresence = createRemoveSocketPresence(
    socket,
    deps.socketsByUserId,
    deps.normalizeUserId,
  );

  socket.on(
    'presence:identify',
    async (payload: RoomJoinConfig, cb?: AckFn) => {
      // Requests that need this socket's user (the tournament attach) wait for
      // an identify still in flight: a client identifies first on connect, but
      // its next request can arrive before the token has been verified.
      let identified!: () => void;
      socket.data.identifyPending = new Promise<void>((resolve) => { identified = resolve; });
      // Identifies on one socket can overlap (token rotation racing a sign-out). Only the newest one may change the
      // socket's identity: a slow verification of the OLD principal finishing after the sign-out must not re-install it.
      const sequence = ((socket.data.identifySequence as number | undefined) ?? 0) + 1;
      socket.data.identifySequence = sequence;
      // A failed, downgraded or unverifiable identify (sign-out, expired/revoked token, guest) must not leave the
      // socket acting as the previous account: drop the verified identity (and its presence).
      const dropIdentity = () => {
        const previous = deps.normalizeUserId(socket.data?.userId);
        if (!previous) return;
        const wentOffline = removeSocketPresence();
        delete socket.data.userId;
        delete socket.data.username;
        if (wentOffline && deps.isUuidLike(previous)) emitPresenceUpdateToFriends(deps, previous, 'offline');
      };
      try {
        const { username, userId } = await deps.resolveSocketIdentity(payload ?? {});
        if (socket.data.identifySequence !== sequence) return cb?.({ ok: false });
        if (!userId) {
          dropIdentity();
          return cb?.({ ok: false });
        }
        // Re-identify is routine: it fires on every reconnect and on every
        // access-token rotation. Only announce a transition the friends list
        // has not already been told about.
        const wasOnline = isOnline(userId);
        removeSocketPresence();
        const heldName = deps.normalizeUserId(socket.data.userId) === userId && typeof socket.data.username === 'string' ? socket.data.username : '';
        socket.data.userId = userId;
        // A failed profile lookup yields the neutral label; do not overwrite a real name this socket already holds.
        if (username === NEUTRAL_PLAYER_LABEL && heldName && heldName !== NEUTRAL_PLAYER_LABEL) {
          /* keep heldName */
        } else {
          socket.data.username = username;
        }
        addSocket(userId, socket.id);
        if (!wasOnline) {
          log.info({ userId }, 'presence identify received');
          emitPresenceUpdateToFriends(deps, userId, 'online');
        }
        cb?.({ ok: true });
      } catch (err: unknown) {
        // Verification could not be completed (429/5xx/timeout). That is not a verdict about this player: keep the
        // socket's existing identity and presence exactly as they are (no dropIdentity), and tell the client to retry.
        if (isAuthUnavailableError(err)) {
          // Same-account refresh keeps identity; a request claiming a DIFFERENT principal (account switch during an
          // outage) drops the held identity first, the safe direction, so A never acts for B's browser.
          if (socket.data.identifySequence === sequence) {
            const claimed = deps.normalizeUserId((payload as { userId?: unknown } | undefined)?.userId);
            if (claimed && claimed !== deps.normalizeUserId(socket.data?.userId)) dropIdentity();
          }
          cb?.(authUnavailableAckPayload(err));
          return;
        }
        // Any other verification failure: a routine token rotation for the SAME account keeps
        // its identity; a request claiming a different principal than the one this socket holds drops it, so the
        // previous account never keeps receiving or acting for a browser that has moved on.
        if (socket.data.identifySequence === sequence) {
          const claimed = deps.normalizeUserId((payload as { userId?: unknown } | undefined)?.userId);
          if (claimed !== deps.normalizeUserId(socket.data?.userId)) dropIdentity();
        }
        cb?.({ ok: false });
      } finally {
        identified();
      }
    },
  );

  socket.on('presence:online', async (argUserIds: unknown, cb?: AckFn) => {
    const friendsOnly = process.env.PRESENCE_ONLINE_FRIENDS_ONLY !== 'false';
    const requesterId = deps.normalizeUserId(socket.data?.userId);
    if (friendsOnly && !requesterId) {
      cb?.({ ok: false, error: 'auth_required' });
      return;
    }
    const limited = presenceOnlineLimiter.take(
      `presence-online:${requesterId ?? `socket:${socket.id}`}`,
      { windowMs: PRESENCE_ONLINE_RATE_WINDOW_MS, max: presenceOnlineRateMax() },
    );
    if (!limited.allowed) {
      cb?.({ ok: false, error: 'rate_limited', retryAfterMs: limited.retryAfterMs });
      return;
    }
    // Filter first (well-formed, unique), then stop at the bound: junk or repeats at the front must not use up the allowance.
    let userIds: string[] = [];
    if (Array.isArray(argUserIds)) {
      const seen = new Set<string>();
      for (const raw of argUserIds) {
        if (userIds.length >= PRESENCE_ONLINE_MAX_IDS) break;
        const id = deps.normalizeUserId(raw);
        if (!id || !PRESENCE_ID_SHAPE.test(id) || seen.has(id)) continue;
        seen.add(id);
        userIds.push(id);
      }
    }
    if (friendsOnly && userIds.length > 0) {
      try {
        const friends = new Set(await getFriendIds(requesterId as string));
        userIds = userIds.filter((id) => friends.has(id));
      } catch {
        // Fail closed: an unreadable friend list must not widen the answer.
        cb?.({ ok: false, error: 'presence_unavailable' });
        return;
      }
    }
    const onlineUserIds = userIds.filter((id) => isOnline(id));
    log.info({
      requested: userIds.length,
      online: onlineUserIds.length,
      registeredUsers: deps.socketsByUserId.size,
    }, 'presence online check');
    cb?.({ ok: true, onlineUserIds });
  });

  const handlePresenceDisconnect = () => {
    const userId = deps.normalizeUserId(socket.data?.userId);
    // removeSocketPresence reports whether this was the user's last socket.
    // Announcing offline unconditionally marked a player offline whenever any
    // one of their tabs closed, while they were still connected in another.
    const wentOffline = removeSocketPresence();
    if (wentOffline && deps.isUuidLike(userId)) {
      emitPresenceUpdateToFriends(deps, userId as string, 'offline');
    }
  };

  return { removeSocketPresence, handlePresenceDisconnect };
}