// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OpponentChip, opponentChipInitial } from './OpponentChip';

describe('OpponentChip', () => {
  it.each(['rookie', 'standard', 'elite', 'master'] as const)('marks the Fritz %s tier with its tier variant and an F', (tier) => {
    const { container } = render(<OpponentChip name="Fritz" tier={tier} />);
    const chip = container.querySelector('.rh-opp-chip');
    expect(chip).not.toBeNull();
    expect(chip?.classList.contains(`rh-opp-chip--${tier}`)).toBe(true);
    expect(chip?.textContent).toBe('F');
  });

  it('shows a human opponent as one initial with no tier variant', () => {
    const { container } = render(<OpponentChip name="  marcela_77" />);
    const chip = container.querySelector('.rh-opp-chip');
    expect(chip?.textContent).toBe('M');
    expect(chip?.className).toBe('rh-opp-chip rh-opp-chip--human');
  });

  it('is decorative: hidden from assistive tech and carries no text of its own beyond the initial', () => {
    const { container } = render(<OpponentChip name="Fritz" tier="elite" />);
    const chip = container.querySelector('.rh-opp-chip');
    expect(chip?.getAttribute('aria-hidden')).toBe('true');
    expect(chip?.hasAttribute('aria-label')).toBe(false);
    expect(chip?.hasAttribute('title')).toBe(false);
  });

  it('never renders the full name, so a long username cannot widen it', () => {
    const { container } = render(<OpponentChip name={'A'.repeat(80)} />);
    expect(container.querySelector('.rh-opp-chip')?.textContent).toBe('A');
  });

  it('falls back to a neutral mark for an empty name', () => {
    const { container } = render(<OpponentChip name="   " />);
    expect(container.querySelector('.rh-opp-chip')?.textContent).toBe('?');
  });

  it('picks a whole letter or digit, never half of a surrogate pair', () => {
    expect(opponentChipInitial('_name')).toBe('N');
    expect(opponentChipInitial('\u{1F3B2}dice')).toBe('D');
    expect(opponentChipInitial('\u{1F3B2}')).toBe('?');
    expect(opponentChipInitial('\u5BF9\u624B')).toBe('\u5BF9');
    expect(opponentChipInitial('\u{20BB7}\u91CE')).toBe('\u{20BB7}');
    expect(opponentChipInitial('42nd')).toBe('4');
    expect(opponentChipInitial('')).toBe('?');
  });
});
