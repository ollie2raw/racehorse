import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { BotMatchFirstGameHintsGate } from './BotMatchFirstGameHintsGate';
import { FIRST_REGULAR_GAME_KEY } from '../../../home/firstRegularGamePolicy';

type Props = Parameters<typeof BotMatchFirstGameHintsGate>[0];

describe('BotMatchFirstGameHintsGate', () => {
  beforeEach(() => window.localStorage.clear());

  it('renders nothing with no flag at all (a veteran), so the chunk is never requested', () => {
    const { container } = render(<BotMatchFirstGameHintsGate {...({} as unknown as Props)} />);
    expect(container.innerHTML).toBe('');
  });

  it('renders nothing (and loads nothing) once the first regular game is done', () => {
    window.localStorage.setItem(FIRST_REGULAR_GAME_KEY, 'done');
    const { container } = render(<BotMatchFirstGameHintsGate {...({} as unknown as Props)} />);
    expect(container.innerHTML).toBe('');
  });

  it('a hint chunk that throws renders nothing instead of a broken screen', () => {
    window.localStorage.setItem(FIRST_REGULAR_GAME_KEY, 'offered');
    // Empty props make the lazy hint component throw on first render; the silent boundary swallows it.
    const { container } = render(<BotMatchFirstGameHintsGate {...({} as unknown as Props)} />);
    expect(container.querySelector('[data-ui="first-game-hint"]')).toBeNull();
  });
});
