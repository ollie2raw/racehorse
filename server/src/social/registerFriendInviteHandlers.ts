import type { Server, Socket } from 'socket.io';
import { getRoom } from '../rooms';
import { getRoomRoster } from '../multiplayer/roomSession';
import { blockStatus } from '../moderation/blockStore';
import { getFriendIds } from './socialAuth';

type AckFn = (payload: unknown) => void;

/** Mirrors the client's FRIEND_CHALLENGE_MATCH_SUMMARY (`client/src/multiplayer/friendChallenge.ts`). */
export const FRIEND_INVITE_MATCH_SUMMARY = '7-Tile · First to 60 · Untimed';

type FriendInvitePayload = {
  toUserId?: string;
  fromUsername?: string;
  fromUserId?: string;
  roomCode?: string;
  inviteUrl?: string;
  inviteId?: string;
  matchSummary?: string;
};

type FriendInviteHandlerDeps = {
  normalizeUserId: (value: unknown) => string | null;
  normalizeUsername: (value: unknown) => string;
  isAuthenticatedUserId: (value: string | null | undefined) => boolean;
};

/**
 * Invites this process has delivered and not yet answered, so a decline can be matched to a real invite: key = invitee, inviter, room.
 * In memory and bounded; an invite is forgotten after INVITE_TTL_MS, on its first decline, or when the oldest entries are pushed out.
 * (FRIEND_DECLINE_REQUIRES_INVITE=false stops the matching.)
 */
const INVITE_TTL_MS = 30 * 60_000;
const INVITE_TRACKED_MAX = 5_000;
const pendingInvites = new Map<string, number>();
const inviteKey = (invitee: string, inviter: string, roomCode: string) => `${invitee}|${inviter}|${roomCode}`;

function notePendingInvite(invitee: string, inviter: string, roomCode: string): void {
  const key = inviteKey(invitee, inviter, roomCode);
  pendingInvites.delete(key);
  pendingInvites.set(key, Date.now() + INVITE_TTL_MS);
  while (pendingInvites.size > INVITE_TRACKED_MAX) {
    const oldest = pendingInvites.keys().next().value;
    if (oldest === undefined) break;
    pendingInvites.delete(oldest);
  }
}

function takePendingInvite(invitee: string, inviter: string, roomCode: string): boolean {
  const key = inviteKey(invitee, inviter, roomCode);
  const expires = pendingInvites.get(key);
  if (expires === undefined) return false;
  pendingInvites.delete(key);
  return expires > Date.now();
}

export function resetPendingFriendInvitesForTests(): void {
  pendingInvites.clear();
}

export function registerFriendInviteHandlers(
  io: Server,
  socket: Socket,
  socketsByUserId: Map<string, Set<string>>,
  deps: FriendInviteHandlerDeps,
): void {
  socket.on('friend:invite', async (payload: FriendInvitePayload, cb?: AckFn) => {
    const roomCode = String(payload?.roomCode ?? '').trim().toUpperCase();
    try {
      getRoom(roomCode);
    } catch {
      socket.emit('friend:invite:error', { ok: false, error: 'room_not_found' });
      cb?.({ ok: false, error: 'room_not_found' });
      return;
    }

    const inviterUserId = deps.normalizeUserId(socket.data?.userId);
    if (!deps.isAuthenticatedUserId(inviterUserId)) {
      cb?.({ ok: false, error: 'not_authenticated' });
      return;
    }

    const roster = getRoomRoster(roomCode);
    const isRoomMember = roster.some((player) => player.userId === inviterUserId);
    if (!isRoomMember) {
      cb?.({ ok: false, error: 'not_room_member' });
      return;
    }

    const toUserId = deps.normalizeUserId(payload?.toUserId);
    if (!toUserId) {
      cb?.({ ok: false, error: 'invalid_target' });
      return;
    }

    // An invite goes only to an accepted friend. A non-friend is answered exactly like an offline player, so the answer cannot be used to
    // ask whether an arbitrary account is online. PRESENCE_ONLINE_FRIENDS_ONLY=false turns the check off.
    if (process.env.PRESENCE_ONLINE_FRIENDS_ONLY !== 'false') {
      let friends: string[];
      try {
        friends = await getFriendIds(inviterUserId!);
      } catch {
        cb?.({ ok: false, error: 'invite_unavailable' });
        return;
      }
      if (!friends.includes(toUserId)) {
        cb?.({ ok: false, error: 'recipient_unreachable' });
        return;
      }
    }

    const targetSockets = socketsByUserId.get(toUserId);
    if (!targetSockets || targetSockets.size === 0) {
      cb?.({ ok: false, error: 'recipient_unreachable' });
      return;
    }

    // A block in either direction is answered exactly like an offline friend,
    // so the inviter can't tell they were blocked. If block state can't be
    // read the invite is not delivered either (fail closed), with a generic
    // retry code that doesn't mention moderation.
    const status = await blockStatus(inviterUserId!, toUserId, 'friend:invite');
    if (status === 'blocked') {
      cb?.({ ok: false, error: 'recipient_unreachable' });
      return;
    }
    if (status === 'unknown') {
      cb?.({ ok: false, error: 'invite_unavailable' });
      return;
    }

    const inviteId = String(payload?.inviteId ?? `${Date.now()}-${roomCode}`).slice(0, 80);
    const inviterUsername = deps.normalizeUsername(socket.data?.username);

    for (const socketId of targetSockets) {
      io.to(socketId).emit('friend:invited', {
        inviteId,
        fromUsername: inviterUsername,
        fromUserId: inviterUserId,
        roomCode,
        // Fixed server text. The sender's `matchSummary` / `inviteUrl` are
        // ignored: relaying them let any player put arbitrary text on another
        // player's screen (App Store Guideline 1.2).
        inviteUrl: '',
        matchSummary: FRIEND_INVITE_MATCH_SUMMARY,
      });
    }

    notePendingInvite(toUserId, inviterUserId!, roomCode);
    cb?.({ ok: true, delivered: true, inviteId });
  });

  socket.on(
    'friend:invite:decline',
    (payload: { toUserId?: string; roomCode?: string; inviteId?: string }) => {
      const declinerUserId = deps.normalizeUserId(socket.data?.userId);
      if (!deps.isAuthenticatedUserId(declinerUserId)) return;
      const challengerUserId = deps.normalizeUserId(payload?.toUserId);
      if (!challengerUserId) return;
      const roomCode = String(payload?.roomCode ?? '').trim().toUpperCase();
      if (process.env.FRIEND_DECLINE_REQUIRES_INVITE !== 'false' && !takePendingInvite(declinerUserId!, challengerUserId, roomCode)) return;
      const challengerSockets = socketsByUserId.get(challengerUserId);
      if (!challengerSockets) return;
      const fromUsername = deps.normalizeUsername(socket.data?.username as string | undefined);
      const inviteId = String(payload?.inviteId ?? '').slice(0, 80);
      for (const socketId of challengerSockets) {
        io.to(socketId).emit('friend:invite:declined', {
          inviteId: inviteId || undefined,
          fromUsername,
          roomCode: roomCode || undefined,
        });
      }
    },
  );
}
