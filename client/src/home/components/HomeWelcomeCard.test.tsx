// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FirstGameCard, WELCOME_COPY } from './HomeFirstGameCard';
import type { WelcomeStep } from '../welcomeStepPolicy';

const HomeWelcomeCard = ({ step, ...p }: { step: WelcomeStep; onStart: () => void; onDismiss: () => void }) => (
  <FirstGameCard copy={WELCOME_COPY[step]} {...p} />
);

afterEach(cleanup);

describe('HomeWelcomeCard', () => {
  it.each([
    ['guided', 'Play your guided first match'],
    ['daily', "Play today's warm-up set"],
    ['fritz', 'Play Fritz'],
  ] as const)('%s: one labelled region, one primary button, one Not now', (step, label) => {
    render(<HomeWelcomeCard step={step} onStart={() => {}} onDismiss={() => {}} />);
    expect(screen.getByRole('region', { name: 'Welcome to Racehorse' })).toBeTruthy();
    expect(screen.getAllByRole('button')).toHaveLength(2);
    expect(screen.getByRole('button', { name: label })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Not now' })).toBeTruthy();
  });
  it('does not take focus on load', () => {
    render(<HomeWelcomeCard step="guided" onStart={() => {}} onDismiss={() => {}} />);
    expect(document.activeElement).toBe(document.body);
  });
  it('daily copy states what a warm-up is', () => {
    render(<HomeWelcomeCard step="daily" onStart={() => {}} onDismiss={() => {}} />);
    expect(screen.getByText(/warm-ups: same deals as everyone/)).toBeTruthy();
    expect(screen.getByText(/streak, not the leaderboard/)).toBeTruthy();
  });
  it('fires the right callbacks', () => {
    const onStart = vi.fn();
    const onDismiss = vi.fn();
    render(<HomeWelcomeCard step="fritz" onStart={onStart} onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Play Fritz' }));
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it('Not now is a full-size (44px) button, not the small one', () => {
    const { container } = render(<HomeWelcomeCard step="fritz" onStart={() => {}} onDismiss={() => {}} />);
    const notNow = Array.from(container.querySelectorAll('button')).find((b) => /not now/i.test(b.textContent ?? ''))!;
    expect(notNow.className).not.toMatch(/rh-btn--sm/);
  });

  it('is a slim line, not a glass card, and keeps its kicker heading for screen readers', () => {
    const { container } = render(<HomeWelcomeCard step="guided" onStart={() => {}} onDismiss={() => {}} />);
    const region = screen.getByRole('region', { name: 'Welcome to Racehorse' });
    expect(region.classList.contains('rh-glass-card')).toBe(false);
    expect(container.querySelector('.rh-glass-card')).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: 'Welcome to Racehorse' })).toBeTruthy();
  });
});
