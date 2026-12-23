// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InviteFriendActions } from './InviteFriendActions';

function setNav(patch: Record<string, unknown>) {
  for (const [k, v] of Object.entries(patch)) {
    Object.defineProperty(navigator, k, { value: v, configurable: true, writable: true });
  }
}

afterEach(() => {
  setNav({ clipboard: undefined, share: undefined });
  Reflect.deleteProperty(document, 'execCommand');
  vi.restoreAllMocks();
});

describe('InviteFriendActions', () => {
  it('renders nothing without a username', () => {
    const { container } = render(<InviteFriendActions username={null} />);
    expect(container).toBeEmptyDOMElement();
    const blank = render(<InviteFriendActions username="  " />);
    expect(blank.container).toBeEmptyDOMElement();
  });

  it('copies the username (no @, no id or email) and says Copied', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav({ clipboard: { writeText } });
    render(<InviteFriendActions username="@ace" />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /copy my username/i })); });
    expect(writeText).toHaveBeenCalledWith('ace');
    expect(screen.getByRole('status').textContent).toBe('Copied');
  });

  it('says so when copying is impossible, never silent', async () => {
    setNav({ clipboard: undefined });
    render(<InviteFriendActions username="ace" />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /copy my username/i })); });
    expect(screen.getByRole('status').textContent).toMatch(/couldn.t copy/i);
    expect(screen.getByRole('status').textContent).toContain('ace');
  });

  it('shares the profile link through navigator.share when present', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    setNav({ share });
    render(<InviteFriendActions username="Ace Of Spades" />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /share invite link/i })); });
    const arg = share.mock.calls[0]![0] as { text: string };
    expect(arg.text).toContain('https://playracehorse.com/players/Ace%20Of%20Spades');
    expect(arg.text).toMatch(/^Add me on Racehorse/);
    expect(screen.getByRole('status').textContent).toBe('Shared');
  });

  it('copies the invite when navigator.share is absent', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav({ clipboard: { writeText }, share: undefined });
    render(<InviteFriendActions username="ace" />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /share invite link/i })); });
    expect(writeText.mock.calls[0]![0]).toContain('https://playracehorse.com/players/ace');
    expect(screen.getByRole('status').textContent).toBe('Copied');
  });

  it('reports failure when neither share nor copy works', async () => {
    setNav({ clipboard: undefined, share: undefined });
    render(<InviteFriendActions username="ace" />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /share invite link/i })); });
    expect(screen.getByRole('status').textContent).toMatch(/couldn.t copy/i);
  });

  it('clears the status after a few seconds (no stale Copied)', async () => {
    vi.useFakeTimers();
    try {
      const writeText = vi.fn().mockResolvedValue(undefined);
      setNav({ clipboard: { writeText } });
      render(<InviteFriendActions username="ace" />);
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: /copy my username/i })); });
      expect(screen.getByRole('status').textContent).toBe('Copied');
      await act(async () => { vi.advanceTimersByTime(3100); });
      expect(screen.getByRole('status').textContent).toBe('');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a dismissed share sheet shows no status and no error', async () => {
    const share = vi.fn().mockRejectedValue(Object.assign(new Error('cancelled'), { name: 'AbortError' }));
    setNav({ share });
    render(<InviteFriendActions username="ace" />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /share invite link/i })); });
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('names the player in the share text and uses full-size (44px) buttons', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    setNav({ share });
    const { container } = render(<InviteFriendActions username="ace" />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /share invite link/i })); });
    expect((share.mock.calls[0]![0] as { text: string }).text).toContain('(ace)');
    expect(container.querySelector('.rh-btn--sm')).toBeNull();
  });
});

