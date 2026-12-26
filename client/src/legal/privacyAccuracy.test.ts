import { describe, expect, it } from 'vitest';
import { privacyPolicy } from './legalContent.mjs';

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

  it('does not promise a retention number for logs or backups', () => {
    const text = collect();
    expect(text).not.toMatch(/backup/i);
  });

  const all = () => JSON.stringify(privacyPolicy(false).sections);

  it('P1: discloses what any signed-in viewer sees on a profile, and that the activity feed and ghost summaries need no sign-in', () => {
    const text = all();
    expect(text).toContain('Any signed-in player who looks up your profile can see your username, rating');
    expect(text).toContain('whether you are online or in a game and in which mode');
    expect(text).toContain('The global activity feed can be read without signing in.');
    expect(text).toContain('can be read without signing in by anyone who has your username or account id');
  });

  it('P2: says what Block does and does not do', () => {
    expect(all()).toContain('It does not remove you from leaderboards or hide your profile from them.');
  });

  it('P3: does not promise that match records are fully cleared on deletion, and does not call profiles public', () => {
    const text = all();
    expect(text).toContain('some match records and server logs of past games may still contain your username or account id');
    expect(text).not.toContain('removed from shared match results');
    expect(text).not.toContain('public profiles');
  });

  it('P4: says usernames are the only user-generated content, with report, block and filter', () => {
    expect(all()).toContain('Your username is the only content you create that other players see, and we offer Report, Block and a username filter');
  });
});
