// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { TurnStatus } from './TurnStatus';

afterEach(cleanup);

it('is a polite live region, so a screen reader hears whose move it is when it changes', () => {
  const { rerender } = render(<TurnStatus label="Your move" isYourTurn />);
  expect(screen.getByRole('status')).toHaveProperty('textContent', 'Your move');
  rerender(<TurnStatus label="Fritz is thinking" isYourTurn={false} />);
  expect(screen.getByRole('status')).toHaveProperty('textContent', 'Fritz is thinking');
});
