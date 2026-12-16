/**
 * Tells the server when this player's seat is "away": they left the match screen in-app (Back / Home) but the room is
 * still joined and the socket is still up, so the server cannot otherwise tell. Pure decision only; the hook emits.
 * A refresh or a closed tab sends nothing (the socket drops and the normal disconnect path runs), and an intentional
 * leave goes through disconnect(), which already abandons or leaves the room.
 */
export type SeatPresenceMark = { roomCode: string; socketId: string } | null;

export type SeatPresenceInput = {
  appMode: string;
  joinedRoomCode: string | null;
  socketId: string | null;
  socketConnected: boolean;
  intentionalDisconnect: boolean;
  mark: SeatPresenceMark;
};

export type SeatPresenceStep = { emit: 'away' | 'present' | null; roomCode?: string; nextMark: SeatPresenceMark };

export function nextSeatPresenceAction(i: SeatPresenceInput): SeatPresenceStep {
  const { mark } = i;
  const markIsCurrent = Boolean(mark && mark.socketId === i.socketId && mark.roomCode === i.joinedRoomCode);
  if (!i.joinedRoomCode || !i.socketId || !i.socketConnected || i.intentionalDisconnect) {
    return { emit: null, nextMark: null };
  }
  // Tournament rooms run their own turn clock, and the multiplayer screen is where the match is shown.
  if (i.appMode === 'multiplayer' || i.appMode === 'tournament') {
    if (markIsCurrent) return { emit: 'present', roomCode: i.joinedRoomCode, nextMark: null };
    return { emit: null, nextMark: null };
  }
  if (markIsCurrent) return { emit: null, nextMark: mark };
  return { emit: 'away', roomCode: i.joinedRoomCode, nextMark: { roomCode: i.joinedRoomCode, socketId: i.socketId } };
}
