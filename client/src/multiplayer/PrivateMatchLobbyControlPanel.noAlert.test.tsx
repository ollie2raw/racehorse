// @vitest-environment jsdom
/**
 * Track C: a failed friend challenge must be reported inside the app, never via
 * the native window.alert() dialog (which blocks the UI thread and breaks the
 * premium feel on the iOS shell).
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrivateMatchLobbyControlPanelProps } from './PrivateMatchLobbyControlPanel';
import type { SendFriendChallengeResult } from './friendChallenge';

vi.mock('./usePrivateMatchLobbyFriends', () => ({
  usePrivateMatchLobbyFriends: () => ({
    friends: [
      { id: 'f1', userId: 'uid-bob', username: 'bob', presence_status: 'online', current_mode: null },
    ],
    friendsLoading: false,
    friendsError: '',
  }),
}));

const { PrivateMatchLobbyControlPanel } = await import('./PrivateMatchLobbyControlPanel');

function props(
  sendFriendChallenge: PrivateMatchLobbyControlPanelProps['sendFriendChallenge'],
): PrivateMatchLobbyControlPanelProps {
  return {
    phase: 'room',
    isConnecting: false,
    serverWaking: false,
    onConnect: vi.fn(),
    roomCode: 'ROOM1',
    onRoomCodeChange: vi.fn(),
    onCreateRoom: vi.fn(),
    onJoinRoom: vi.fn(),
    pendingLobbyAction: null,
    joinedRoom: 'ROOM1',
    players: [{ userId: 'h', username: 'host', seat: 0 } as never],
    isRoomHost: true,
    onLeaveRoom: vi.fn(),
    onStartGame: vi.fn(),
    pendingStart: false,
    onCopyInviteLink: vi.fn(),
    onCopyRoomCode: vi.fn(),
    roomRecoveryState: 'idle',
    roomRecoveryMessage: '',
    onRetryRoomRecovery: vi.fn(),
    winTarget: 60,
    isRatedEligible: true,
    pendingChallenge: null,
    pendingInviteActive: false,
    pendingInviteName: null,
    lobbyError: '',
    socket: null,
    sendFriendChallenge,
  };
}

async function openPickerAndChallenge() {
  fireEvent.click(await screen.findByRole('button', { name: /Invite a friend/i }));
  const challenge = await screen.findByRole('button', { name: /^Challenge$/i });
  const before = document.body.textContent ?? '';
  fireEvent.click(challenge);
  return before;
}

describe('PrivateMatchLobbyControlPanel: challenge failures stay in-app', () => {
  let alertSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => undefined);
  });
  afterEach(() => {
    alertSpy.mockRestore();
  });

  const failures: Array<[string, () => Promise<SendFriendChallengeResult>]> = [
    ['unreachable friend', async () => ({ ok: false, error: 'unreachable' })],
    ['room_failed result', async () => ({ ok: false, error: 'room_failed' })],
    ['thrown error', async () => { throw new Error('boom'); }],
  ];

  it.each(failures)('%s: no window.alert, and a visible in-app message appears', async (_label, send) => {
    render(<PrivateMatchLobbyControlPanel {...props(send)} />);
    const before = await openPickerAndChallenge();

    await waitFor(() => expect(document.querySelector('.pml-friend-row button:not([disabled])')).not.toBeNull());
    expect(alertSpy).not.toHaveBeenCalled();
    await waitFor(() => {
      const after = document.body.textContent ?? '';
      expect(after).not.toBe(before);
      expect(after).toMatch(/couldn.t|could not|unable|failed|not reachable|try again|unavailable|went wrong/i);
    });
    expect(alertSpy).not.toHaveBeenCalled();
    expect(document.body.textContent ?? '').not.toMatch(/boom|Error:/);
  });

  it('a successful challenge neither alerts nor shows an error message', async () => {
    const send = vi.fn(async () => ({ ok: true as const, inviteId: 'i1', roomCode: 'ROOM1', expiresAt: Date.now() + 60_000 }));
    render(<PrivateMatchLobbyControlPanel {...props(send)} />);
    await openPickerAndChallenge();
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(alertSpy).not.toHaveBeenCalled();
    expect(document.body.textContent ?? '').not.toMatch(/couldn.t|could not|unable|failed to/i);
  });
});
