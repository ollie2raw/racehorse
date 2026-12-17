import { describe, expect, it } from 'vitest';
import { SUPPORT_PAGE, TERMS_OF_USE } from './legalContent.mjs';

const section = (doc: { sections: Array<{ id: string; blocks: unknown[] }> }, id: string) =>
  JSON.stringify(doc.sections.find((s) => s.id === id)?.blocks ?? []);

describe('Terms: conduct, reports and enforcement (owner-approved wording)', () => {
  it('says objectionable content and abusive behaviour are not tolerated, first in the conduct section', () => {
    const conduct = TERMS_OF_USE.sections.find((s) => s.id === 'conduct')!;
    expect(String(conduct.blocks[0])).toMatch(/no tolerance for objectionable content or abusive behaviou?r/i);
  });

  it('commits to reviewing every report and aiming to act within 24 hours, with a receipt only', () => {
    const conduct = section(TERMS_OF_USE, 'conduct');
    expect(conduct).toMatch(/review every report and aim to act on it within 24 hours/);
    expect(conduct).toMatch(/confirmation that your report was sent/);
    expect(conduct).toMatch(/do not tell you what action we took against another player/);
  });

  it('no longer disclaims any response time for reports', () => {
    expect(JSON.stringify(TERMS_OF_USE.sections)).not.toMatch(/cannot promise a particular outcome or response time/);
  });

  it('allows acting without warning in severe cases only, and permanent loss for serious or repeated breaches', () => {
    const enforcement = section(TERMS_OF_USE, 'enforcement');
    expect(enforcement).toMatch(/severe cases/i);
    expect(enforcement).toMatch(/without warning/i);
    expect(enforcement).toMatch(/permanently/i);
    // "without warning" appears only in the severe-case sentence.
    expect((enforcement.match(/without warning/gi) ?? []).length).toBe(1);
  });
});

describe('Support page: reporting', () => {
  it('states the same 24-hour aim and the receipt-only policy, and keeps the general email caveat separate', () => {
    const reporting = JSON.stringify(SUPPORT_PAGE.sections.find((s) => s.id === 'reporting-and-blocking')!.blocks);
    expect(reporting).toMatch(/within 24 hours/);
    expect(reporting).toMatch(/confirmation that your report was sent/);
    expect(reporting).toMatch(/do not tell you what action we took/);
    const contact = JSON.stringify(SUPPORT_PAGE.sections.find((s) => s.id === 'contact-us')!.blocks);
    expect(contact).toMatch(/questions/i);
    expect(contact).toMatch(/guaranteed response time/);
  });
});
