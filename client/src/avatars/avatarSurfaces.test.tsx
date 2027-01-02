// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('./avatarStore', () => ({
  useAvatarUrl: (userId: string | null | undefined) => (userId === 'picked' ? '/fixture/circle.webp' : null),
}));

import { OpponentChip } from '../components/OpponentChip';
import { PlayerInitialsAvatar } from '../components/hub';
import { PlayerIdentityHeader } from '../identity/components/PlayerIdentityHeader';
import IncomingFriendChallengeCard from '../multiplayer/IncomingFriendChallengeCard';
import { loadAvatarPicture } from './avatarPictureLoader';

beforeAll(async () => {
  vi.stubEnv('VITE_ENABLE_AVATARS', 'true');
  await loadAvatarPicture();
});
afterEach(cleanup);

const art = (node: Element) => node.querySelector('img')?.getAttribute('src') ?? null;

const identity = (userId: string) => (
  <PlayerIdentityHeader
    subject={{ userId, username: 'ada', avatarUrl: null, presence: 'online', currentMode: null, isCurrentUser: false, friendshipStatus: 'none' }}
    competitive={{ rating: 900, peakRating: 900, globalRank: null, provisional: false, rankedGames: 1, wins: 0, losses: 0, winRate: 0, currentStreak: 0, bestStreak: 0 } as never}
    canInteract={false}
    addingFriend={false}
    onAddFriend={() => {}}
  />
);

const challenge = (fromUserId: string) => (
  <IncomingFriendChallengeCard
    invite={{ inviteId: 'i', fromUsername: 'ada', fromUserId, roomCode: 'ABCD', inviteUrl: '', matchSummary: '' }}
    joining={false}
    onAccept={() => {}}
    onDecline={() => {}}
  />
);

describe('initials surfaces draw the picked character', () => {
  it.each([
    ['hub avatar', (id: string) => <PlayerInitialsAvatar username="ada" userId={id} />],
    ['match HUD chip', (id: string) => <OpponentChip name="ada" userId={id} />],
    ['public profile header', identity],
    ['incoming challenge', challenge],
  ])('%s', (_name, build) => {
    const picked = render(build('picked'));
    expect(art(picked.container)).toBe('/fixture/circle.webp');
    picked.unmount();
    const plain = render(build('plain'));
    expect(art(plain.container)).toBeNull();
    expect(plain.container.textContent?.toLowerCase()).toContain('a');
  });
});
