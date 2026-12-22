// @vitest-environment jsdom
/** Every mode hub ends with the quiet footer: what Racehorse is, plus Privacy, Terms and Support. */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DailyFritzHubView } from '../dailyFritz/DailyFritzHubView';
import { buildDailyFritzHubViewModel } from '../dailyFritz/dailyFritzHubViewModel';
import { RACEHORSE_TAGLINE } from './LegalFooter';
import { HOME_SIGNED_OUT_HERO } from '../screens/HomeScreen';

vi.mock('../components', () => ({ GlobalNav: () => null, BoneyardStackIcon: () => null }));

afterEach(cleanup);

function expectFooter(onNavigate: ReturnType<typeof vi.fn>) {
  const footer = screen.getByRole('contentinfo');
  expect(within(footer).getByText(RACEHORSE_TAGLINE)).toBeTruthy();
  for (const [name, href] of [['Privacy', '/privacy'], ['Terms', '/terms'], ['Support', '/support']]) {
    expect(within(footer).getByRole('link', { name }).getAttribute('href')).toBe(href);
  }
  fireEvent.click(within(footer).getByRole('link', { name: 'Support' }));
  expect(onNavigate).toHaveBeenCalledWith('support');
}

describe('hub footers', () => {
  it('makes only claims true on every screen it shows on (no account-free promise: Daily Fritz needs an account)', () => {
    expect(RACEHORSE_TAGLINE).not.toMatch(/no account/i);
    expect(RACEHORSE_TAGLINE).toMatch(/free to play, no wagering/i);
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
