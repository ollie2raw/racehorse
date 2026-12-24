import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { RotateOverlay } from './RotateOverlay';

afterEach(() => vi.restoreAllMocks());

describe('RotateOverlay', () => {
  it('tells the player to rotate and offers a way out for a phone whose rotation is locked', () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    render(<RotateOverlay />);
    expect(screen.getByRole('heading', { name: 'Rotate to Play' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(back).toHaveBeenCalledTimes(1);
  });
});
