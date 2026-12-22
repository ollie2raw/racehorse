// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { wipeDeviceDataAfterAccountDeletion } from './deviceDataWipe';

describe('wipeDeviceDataAfterAccountDeletion', () => {
  beforeEach(() => { window.localStorage.clear(); window.sessionStorage.clear(); });

  it('removes what is about the player and their games, and keeps device preferences', () => {
    const personal = [
      'racehorse_last_room_code', 'racehorse:daily-fritz:today:user-a', 'racehorse:daily-fritz:v3:attempt-1:game:1', 'racehorse:daily-fritz-admin-key',
      'rh_journey_progress_v1', 'racehorse:learn:profile:v1', 'racehorse_review_snapshots_v1', 'racehorse_game_record_outbox_v1',
      'racehorse_move_analysis_history_v1', 'rh.puzzleRush.pendingComplete.v1:u1:run-9', 'racehorse.reviewCompletionJob.v2:abc', 'rh_first_regular_game_v1',
      'racehorse_guest_identity_v1', 'sb-fisfadjqllojdzibcdfx-auth-token', 'username_onboarding_dismissed', 'rh_fritz_session', 'rh:guest-seat:ABCD12:guest-42',
      'racehorse_nobrainer_solved_v1:u1',
    ];
    const kept = ['racehorse_game_speed', 'racehorse_haptics', 'racehorse_muted', 'racehorse_board_camera_policy', 'racehorse_bot_deal_size', 'racehorse_bot_fritz_tier', 'hasSeenWelcome', 'unrelated_other_app_key'];
    for (const k of [...personal, ...kept]) window.localStorage.setItem(k, '1');
    window.sessionStorage.setItem('anything', '1');

    wipeDeviceDataAfterAccountDeletion();

    for (const k of personal) expect(window.localStorage.getItem(k), k).toBeNull();
    for (const k of kept) expect(window.localStorage.getItem(k), k).toBe('1');
    expect(window.sessionStorage.length).toBe(0);
  });

  it('never throws when storage is unavailable', () => {
    const broken = { get length(): number { throw new Error('denied'); }, key() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); }, clear() { throw new Error('denied'); } } as unknown as Storage;
    expect(() => wipeDeviceDataAfterAccountDeletion(broken, broken)).not.toThrow();
  });
});
