// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import GameOverModal from './GameOverModal';

afterEach(cleanup);

const base = { open: true, ariaLabel: 'x', title: 'Victory', scores: [], primaryLabel: 'Go', onPrimary: vi.fn() };

describe('GameOverModal guided-split modifier', () => {
  it('adds dfd--guided-split only for the guided-split layout', () => {
    render(<GameOverModal {...base} layout="guided-split" />);
    const card = document.querySelector('.dfd')!;
    expect(card.classList.contains('dfd--wide')).toBe(true);
    expect(card.classList.contains('dfd--guided-split')).toBe(true);
    cleanup();
    render(<GameOverModal {...base} />);
    const plain = document.querySelector('.dfd')!;
    expect(plain.classList.contains('dfd--guided-split')).toBe(false);
    expect(plain.classList.contains('dfd--wide')).toBe(false);
  });
});
