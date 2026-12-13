// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { OpponentDisconnectBanner } from './OpponentDisconnectBanner';

afterEach(cleanup);

describe('OpponentDisconnectBanner', () => {
  it('renders the message in a polite status region', () => {
    render(<OpponentDisconnectBanner message="Opponent disconnected. Waiting up to 30s for them to return." />);
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Waiting up to 30s');
    expect(status.getAttribute('aria-live')).toBe('polite');
  });

  it('renders nothing for an empty or missing message', () => {
    const { container, rerender } = render(<OpponentDisconnectBanner message="" />);
    expect(container.firstChild).toBeNull();
    rerender(<OpponentDisconnectBanner message={null} />);
    expect(container.firstChild).toBeNull();
    rerender(<OpponentDisconnectBanner />);
    expect(container.firstChild).toBeNull();
  });
});
