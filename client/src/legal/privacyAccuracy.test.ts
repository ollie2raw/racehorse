import { describe, expect, it } from 'vitest';
import { privacyPolicy, TERMS_OF_USE } from './legalContent.mjs';

/**
 * Pins the Privacy Policy sentences that were audited against the code (docs/ops/app-privacy-crosscheck-2026-12-24.md, gaps G2, G3, G4).
 * If the code behind one of them changes, change the sentence and this test together.
 */
const collect = () => JSON.stringify(privacyPolicy(false).sections.find((s) => s.id === 'what-we-collect')!.blocks);

describe('Privacy Policy accuracy pins', () => {
  it('G2: names the onboarding-funnel steps and what the sign-up events do not record, before VITE_ONBOARDING_FUNNEL is turned on', () => {
    const text = collect();
    expect(text).toContain(
      'steps in a tournament, and steps in learning to play, starting the guided match and creating an account, with details like the mode and date and the app version.',
    );
    expect(text).toContain(
      'The sign-up events record only that sign-up was submitted or completed and whether verification was pending, never your email, username or password.',
    );
  });

  it('G3: says the server application log may record the address of a rate-limited request, for the hosting provider log retention period', () => {
    const text = collect();
    expect(text).toContain('our server application log may record the network address and forwarding headers of that request');
    expect(text).toContain('kept for the retention period of our hosting provider’s logs');
  });

  it('G4: says where the analytics identifier lives on the website and in the iOS app', () => {
    const text = collect();
    expect(text).toContain('on the website, in your browser’s local storage and in a cookie; in the iOS app, on the device');
  });

  it('G2: the guest flag on sign-up events is disclosed only when guest play is, so the guest-off policy never mentions guests', () => {
    expect(JSON.stringify(privacyPolicy(false).sections)).not.toMatch(/guest/i);
    expect(JSON.stringify(privacyPolicy(true).sections)).toContain('analytics events for creating an account also record whether you started as a guest');
  });

  it('does not mention backups (whether they exist is unconfirmed)', () => {
    const text = collect();
    expect(text).not.toMatch(/backup/i);
  });

  const all = () => JSON.stringify(privacyPolicy(false).sections);

  it('P1: lists what is readable without signing in, apart from the purposes list', () => {
    const section = privacyPolicy(false).sections.find((s) => s.id === 'who-can-see-it');
    const text = JSON.stringify(section);
    // Facts come from the server social, ranking, puzzle-rush and ghost route files.
    expect(text).toContain('Readable without signing in:');
    for (const key of ['activity feed: usernames, account ids, results, scores, dates', 'rating changes', 'Leaderboards: usernames, account ids, ratings, games played, puzzle scores and dates', 'peak rating, rank, ranked games played and current win streak', 'positions and moves of recent games with dates']) {
      expect(text).toContain(key);
    }
    expect(text).toContain('Readable by any signed-in player who views your profile');
    expect(JSON.stringify(privacyPolicy(false).sections.find((s) => s.id === 'how-we-use-it'))).not.toContain('without signing in');
  });

  it('P2: says what Block does not do, and that a tournament bracket can still pair blocked players', () => {
    expect(all()).toContain('Blocking a player does not remove you from leaderboards or the activity feed they see');
    expect(JSON.stringify(TERMS_OF_USE.sections)).toContain('A tournament bracket can still pair you');
  });

  it('P3: deletion does not promise full removal from match records, and profiles are not called public', () => {
    const text = all();
    expect(text).toContain('some match records and logs may still contain your username or account id');
    expect(text).toContain('Some information survives after deletion:');
    expect(text).not.toContain('removed from shared match results');
    expect(text).not.toContain('public profiles');
  });

  it('P5: the purposes list keeps the matching and result-verification line', () => {
    expect(JSON.stringify(privacyPolicy(false).sections.find((s) => s.id === 'how-we-use-it'))).toContain('To match you with opponents, verify results and keep games fair.');
  });

  it('P4: says usernames are the only user-generated content', () => {
    expect(all()).toContain('Usernames are the only content you create that others see.');
  });
});
