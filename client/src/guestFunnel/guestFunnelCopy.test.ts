import { describe, expect, it } from 'vitest';
import { GUEST_FUNNEL_COPY } from './guestFunnelCopy';

/** The Daily strength-claim denylist (dailyFritzCopy.noStrengthClaims.test.tsx), applied to every string the funnel can show. */
const STRENGTH = [/\belite\b/i, /\bmaster\b/i, /\brookie\b/i, /\bstandard (fritz|tier|level|difficulty)\b/i, /\bstrongest\b/i, /\bbrutal\b/i, /\bweaker\b/i, /\beasier\b/i, /\bsofter\b/i, /\bharder\b/i, /\bstronger\b/i, /\btougher\b/i, /\bstrong (play|opponent)\b/i, /\bsame fritz\b/i, /\bbeginner\b/i, /\bexpert\b/i, /\bworld.?class\b/i];
const FAKE_URGENCY = [/\blimited\b/i, /\bhurry\b/i, /\bdon'?t miss\b/i, /\bonly \d/i, /\bexpires?\b/i, /\blast chance\b/i, /\bnow or\b/i, /\b\d+ (players|people)\b/i];
const SAVES = [/\bsaved\b/i, /\bwe('| wi)ll keep\b/i, /\bnothing is lost\b/i, /\bnothing you have played\b/i];

const all = Object.entries(GUEST_FUNNEL_COPY);

describe('guest funnel copy table', () => {
  it('has no strength claims, fake urgency, or invented numbers', () => {
    for (const [key, text] of all) {
      for (const re of [...STRENGTH, ...FAKE_URGENCY]) expect({ key, hit: re.test(text) }).toEqual({ key, hit: false });
      expect({ key, digits: /\d/.test(text) }).toEqual({ key, digits: false });
    }
  });

  it('never claims a practice game is saved, kept or recoverable', () => {
    for (const [key, text] of all) {
      for (const re of SAVES) expect({ key, hit: re.test(text) }).toEqual({ key, hit: false });
    }
  });

  it('says plainly that practice is not linked to an account and is not today\'s set', () => {
    expect(GUEST_FUNNEL_COPY.dailyTryNote).toMatch(/not today's set/i);
    expect(GUEST_FUNNEL_COPY.dailyTryNote).toMatch(/isn't linked to an account/i);
    expect(GUEST_FUNNEL_COPY.inviteText).toMatch(/isn't linked to an account/i);
  });

  it('keeps every line short enough for a phone hub (no paragraphs)', () => {
    for (const [key, text] of all) expect({ key, ok: text.length <= 190 }).toEqual({ key, ok: true });
  });
});
