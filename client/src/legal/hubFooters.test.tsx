// @vitest-environment jsdom
/** Every mode hub ends with one quiet line: the copyright on the left, Privacy, Terms and Support on the right. */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DailyFritzHubView } from '../dailyFritz/DailyFritzHubView';
import { buildDailyFritzHubViewModel } from '../dailyFritz/dailyFritzHubViewModel';
import { LegalFooter } from './LegalFooter';
import * as legalFooterModule from './LegalFooter';
import { HOME_SIGNED_OUT_HERO } from '../screens/HomeScreen';

vi.mock('../components', () => ({ GlobalNav: () => null, BoneyardStackIcon: () => null }));

afterEach(cleanup);

function expectFooter(onNavigate: ReturnType<typeof vi.fn>) {
  const footer = screen.getByRole('contentinfo');
  expect(footer.querySelector('.rh-site-footer__copyright')?.textContent).toBe('© 2026 Racehorse Dominoes');
  expect(footer.textContent).not.toMatch(/competitive dominoes|free to play/i);
  for (const [name, href] of [['Privacy', '/privacy'], ['Terms', '/terms'], ['Support', '/support']]) {
    expect(within(footer).getByRole('link', { name }).getAttribute('href')).toBe(href);
  }
  fireEvent.click(within(footer).getByRole('link', { name: 'Support' }));
  expect(onNavigate).toHaveBeenCalledWith('support');
}

describe('hub footers', () => {
  it('has no tagline: the footer is the copyright and the legal links, copyright first (left), links last (right)', () => {
    expect('RACEHORSE_TAGLINE' in legalFooterModule).toBe(false);
    render(<LegalFooter onNavigate={vi.fn()} />);
    const footer = screen.getByRole('contentinfo');
    expect(footer.querySelector('.rh-site-footer__tagline')).toBeNull();
    const kids = Array.from(footer.children);
    expect(kids).toHaveLength(2);
    expect(kids[0].textContent).toBe('© 2026 Racehorse Dominoes');
    expect(kids[1].matches('nav.rh-legal-links')).toBe(true);
  });

  it('keeps the home hero claim true (Daily Fritz needs an account, solo does not)', () => {
    expect(HOME_SIGNED_OUT_HERO).toMatch(/no account needed to play solo/i);
  });

  it.each([false, true])('Daily Fritz hub (signed in: %s)', (signedIn) => {
    const onNavigate = vi.fn();
    render(
      <DailyFritzHubView
        hub={buildDailyFritzHubViewModel(null, null, 0, false, signedIn)}
        heroSrc={null}
        hubError={null}
        startActionPending={false}
        onBack={vi.fn()}
        onOpenAuth={vi.fn()}
        onSetAction={vi.fn()}
        onOpenLeaderboard={vi.fn()}
        onNavigate={onNavigate}
      />,
    );
    expectFooter(onNavigate);
  });
});
