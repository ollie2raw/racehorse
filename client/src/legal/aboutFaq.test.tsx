// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SUPPORT_PAGE, TERMS_OF_USE } from './legalContent.mjs';

vi.mock('../components/GlobalNav', () => ({ GlobalNav: () => null }));
const { default: LegalScreen } = await import('./LegalScreen');

afterEach(cleanup);

const QUESTIONS: Array<[string, RegExp]> = [
  ['What is Racehorse?', /dominoes/i],
  ['Is it free? Is there any gambling?', /no wagering/i],
  ['How does Daily Fritz work?', /best of 3/i],
  ['How does Puzzle Rush work?', /clock/i],
  ['Where do I get help?', /Contact us/],
];

function sectionText(id: string): string {
  const s = SUPPORT_PAGE.sections.find((x) => x.id === id)!;
  return s.blocks.flat().join(' ');
}

it('the Support page answers each About and FAQ question in plain words', () => {
  render(<LegalScreen page="support" />);
  for (const [question, answer] of QUESTIONS) {
    const heading = screen.getByRole('heading', { level: 2, name: question });
    expect(within(heading.closest('section')!).getByText(answer, { exact: false })).toBeTruthy();
  }
  const dailyFritz = screen.getByRole('heading', { level: 2, name: 'How does Daily Fritz work?' }).closest('section')!;
  expect(dailyFritz.textContent).toMatch(/midnight Pacific/);
  expect(dailyFritz.textContent).toMatch(/first three sets are warm-ups/i);
  expect(dailyFritz.textContent).toMatch(/not the board/i);
  expect(dailyFritz.textContent).toMatch(/skunk in game 1 does not end the set/i);
});

it('the free and no-gambling answer says what the Terms and the footer tagline say, and nothing more', () => {
  const terms = TERMS_OF_USE.sections.find((s) => s.id === 'no-gambling')!.blocks.join(' ');
  const faq = sectionText('about-free');
  for (const claim of ['free to play', 'no wagering', 'no betting', 'real-money', 'prize', 'nothing to buy', 'no cash value']) {
    expect(terms.toLowerCase()).toContain(claim);
  }
  for (const claim of ['free to play', 'no wagering', 'no real-money', 'no prizes', 'nothing to buy']) {
    expect(faq.toLowerCase()).toContain(claim);
  }
  expect(faq).not.toMatch(/\b(ads?|subscriptions?|premium|age|kids)\b/i);
});

it('the page footer still links to Terms and Privacy', () => {
  const onNavigate = vi.fn();
  render(<LegalScreen page="support" onNavigate={onNavigate} />);
  const footer = screen.getByRole('navigation', { name: 'Legal and support' });
  fireEvent.click(within(footer).getByRole('link', { name: 'Terms' }));
  fireEvent.click(within(footer).getByRole('link', { name: 'Privacy' }));
  expect(onNavigate).toHaveBeenNthCalledWith(1, 'terms');
  expect(onNavigate).toHaveBeenNthCalledWith(2, 'privacy');
});
