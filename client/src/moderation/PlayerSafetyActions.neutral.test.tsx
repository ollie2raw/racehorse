// @vitest-environment jsdom
// Documents what the client shows when the server answers a report or block for an unknown id with a plain success
// (the neutral answer). The client cannot tell that case from a real one, and its state is local to the open screen.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchBlockedUserIds = vi.fn();
const blockUser = vi.fn();
const reportUser = vi.fn();
vi.mock('./moderationApi', () => ({
  fetchBlockedUserIds: () => fetchBlockedUserIds(),
  blockUser: (id: string) => blockUser(id),
  reportUser: (input: unknown) => reportUser(input),
  unblockUser: vi.fn(),
}));

const { PlayerSafetyActions } = await import('./PlayerSafetyActions');

describe('PlayerSafetyActions with a neutral success answer', () => {
  beforeEach(() => {
    fetchBlockedUserIds.mockReset().mockResolvedValue([]);
    blockUser.mockReset().mockResolvedValue({ error: null });
    reportUser.mockReset().mockResolvedValue({ error: null });
  });

  it('shows the ordinary blocked state for a success answer, only for the open screen (the list is not touched)', async () => {
    const onToast = vi.fn();
    render(<PlayerSafetyActions subjectUserId="u-1" subjectUsername="rival" onToast={onToast} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Block' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Block' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Block' })[0]!);
    await waitFor(() => expect(onToast).toHaveBeenCalledWith('rival is blocked.'));
    expect(screen.getByRole('button', { name: 'Unblock' })).toBeInTheDocument();
    // Nothing else is derived from the answer: the blocked list is only ever read from the server, so a fresh mount shows it as it is there.
    expect(fetchBlockedUserIds).toHaveBeenCalledTimes(1);
  });

  it('a fresh mount reads the server list, so an id the server never stored shows as not blocked', async () => {
    render(<PlayerSafetyActions subjectUserId="u-1" subjectUsername="rival" onToast={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Block' })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Unblock' })).toBeNull();
  });

  it('a report that gets a success answer is thanked, as for any report', async () => {
    const onToast = vi.fn();
    render(<PlayerSafetyActions subjectUserId="u-1" subjectUsername="rival" onToast={onToast} />);
    fireEvent.click(screen.getByRole('button', { name: 'Report' }));
    fireEvent.click(screen.getAllByRole('button').find((b) => b.className.includes('choice'))!);
    await waitFor(() => expect(onToast).toHaveBeenCalledWith('Report sent. Thanks for letting us know.'));
  });
});
