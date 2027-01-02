import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RoomReactions } from './RoomReactions';
import { ROOM_REACTION_EMOTES } from '../multiplayer/roomReactionEmotes';

function open() {
  fireEvent.click(screen.getByRole('button', { name: 'Open reactions' }));
}

describe('RoomReactions', () => {
  it('offers only the six preset emotes and no text input', () => {
    const onSendEmote = vi.fn();
    const { container } = render(<RoomReactions feed={[]} onSendEmote={onSendEmote} />);
    open();

    expect(container.querySelector('input, textarea, form, [contenteditable]')).toBeNull();
    const buttons = ROOM_REACTION_EMOTES.map((e) => screen.getByRole('button', { name: e }));
    expect(buttons).toHaveLength(6);

    fireEvent.click(screen.getByRole('button', { name: '🎉' }));
    expect(onSendEmote).toHaveBeenCalledWith('🎉');
  });

  it('hides Report when there is no reportable opponent', () => {
    render(<RoomReactions feed={[]} onSendEmote={vi.fn()} reportTarget={null} onReport={vi.fn()} />);
    open();
    expect(screen.queryByRole('button', { name: /^Report / })).toBeNull();
  });

  it('reports the opponent with a predefined category and no typed text', async () => {
    const onReport = vi.fn().mockResolvedValue({ error: null });
    const target = { userId: '22222222-2222-4222-8222-222222222222', username: 'rival' };
    const { container } = render(
      <RoomReactions feed={[]} onSendEmote={vi.fn()} reportTarget={target} onReport={onReport} />,
    );
    open();

    fireEvent.click(screen.getByRole('button', { name: 'Report rival' }));
    expect(container.querySelector('input, textarea')).toBeNull();
    for (const label of ['Inappropriate username', 'Harassment / abusive behavior', 'Cheating', 'Other']) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy();
    }

    fireEvent.click(screen.getByRole('button', { name: 'Cheating' }));
    await waitFor(() => expect(screen.getByText(/Report sent/)).toBeTruthy());
    expect(onReport).toHaveBeenCalledWith(target, 'cheating');
  });

  describe('the report dialog on a sideways phone', () => {
    const rival = { userId: '22222222-2222-4222-8222-222222222222', username: 'rival' };
    beforeEach(() => {
      document.documentElement.classList.add('rh-native');
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('landscape'), media: query }));
    });
    afterEach(() => {
      document.documentElement.classList.remove('rh-native');
      vi.unstubAllGlobals();
    });

    /** The match controls are hidden by CSS exactly while this class is on. */
    const controlsHidden = (container: HTMLElement) => container.querySelector('.rr-report-active') !== null;
    function startReport(onReport: () => Promise<{ error: string | null }> = vi.fn().mockResolvedValue({ error: null })) {
      const view = render(<RoomReactions feed={[]} onSendEmote={vi.fn()} reportTarget={rival} onReport={onReport} />);
      open();
      fireEvent.click(screen.getByRole('button', { name: 'Report rival' }));
      return view;
    }

    it('is a centred modal, takes focus and hides the controls', () => {
      const { container } = startReport();
      const dialog = screen.getByRole('dialog', { name: 'Report rival' });
      expect(dialog.parentElement).toBe(document.body);
      expect(dialog).toHaveClass('rr-pop--centered');
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      expect(dialog.contains(document.activeElement)).toBe(true);
      expect(controlsHidden(container)).toBe(true);
    });

    it.each([
      ['Cancel', () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))],
      ['Escape', () => fireEvent.keyDown(window, { key: 'Escape' })],
      ['a tap outside', () => fireEvent.pointerDown(document.body)],
    ])('%s brings the controls and focus back', (_name, close) => {
      const { container } = startReport();
      close();
      expect(controlsHidden(container)).toBe(false);
      expect(screen.queryByRole('dialog', { name: 'Report rival' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Open reactions' })).toHaveFocus();
    });

    it.each(['outside', 'Cancel'])('a late answer after closing (%s) never hides the controls again', async (how) => {
      let answer!: (r: { error: string | null }) => void;
      const { container } = startReport(() => new Promise((resolve) => { answer = resolve; }));
      fireEvent.click(screen.getByRole('button', { name: 'Cheating' }));
      if (how === 'outside') fireEvent.pointerDown(document.body);
      else fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await act(async () => { answer({ error: null }); });
      expect(controlsHidden(container)).toBe(false);
      expect(screen.queryByText(/Report sent/)).toBeNull();
    });

    it('keeps the name if the opponent leaves while it is open', () => {
      const { rerender } = startReport();
      rerender(<RoomReactions feed={[]} onSendEmote={vi.fn()} reportTarget={null} onReport={vi.fn()} />);
      expect(screen.getByText('Why are you reporting rival?')).toBeTruthy();
    });
  });

  it('on a desktop the report choices stay in the reactions panel', () => {
    const target = { userId: '22222222-2222-4222-8222-222222222222', username: 'rival' };
    const { container } = render(<RoomReactions feed={[]} onSendEmote={vi.fn()} reportTarget={target} onReport={vi.fn()} />);
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Report rival' }));
    expect(container.querySelector('.rr-pop:not(.rr-pop--centered)')).not.toBeNull();
  });
});
