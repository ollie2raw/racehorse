// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { Modal } from '../components/primitives/Modal';
import LeaveGameModal from '../components/LeaveGameModal';

afterEach(cleanup);

function Opener() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>Open it</button>
      <Modal open={open} onClose={() => setOpen(false)} title="Thing">
        <button type="button">First</button>
        <button type="button">Last</button>
      </Modal>
    </div>
  );
}

describe('dialog focus management', () => {
  it('moves focus into the dialog, keeps Tab inside it, and returns focus to the opener on close', () => {
    render(<Opener />);
    const opener = screen.getByRole('button', { name: 'Open it' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Thing' });
    expect(dialog.contains(document.activeElement)).toBe(true);

    // Tab from the last control wraps to the first; Shift+Tab from the first wraps to the last.
    const last = screen.getByRole('button', { name: 'Last' });
    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(last);
    const first = dialog.querySelector<HTMLElement>('button')!;
    first.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('the leave-game confirmation takes focus, closes on Escape as Cancel, and is not left behind', () => {
    const onCancel = vi.fn();
    render(<LeaveGameModal onCancel={onCancel} onLeave={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Leave game confirmation' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe('result overlays', () => {
  it('Play vs Fritz result is a modal dialog that takes focus, keeps Tab inside, and still works with a mouse', async () => {
    const { PlayVsFritzResultOverlay } = await import('../bot/PlayVsFritzResultOverlay');
    const onRematch = vi.fn();
    render(<PlayVsFritzResultOverlay won opponentLabel="Fritz" youScore={67} botScore={23} onRematch={onRematch} onChangeSetup={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Play vs Fritz result' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.contains(document.activeElement)).toBe(true);
    const buttons = Array.from(dialog.querySelectorAll<HTMLElement>('button'));
    buttons[buttons.length - 1].focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(buttons[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Rematch' }));
    expect(onRematch).toHaveBeenCalledTimes(1);
  });

  it('Game over takes focus and Escape closes it', async () => {
    const { default: GameOverModal } = await import('../components/GameOverModal');
    const onClose = vi.fn();
    render(<GameOverModal open ariaLabel="Match over" title="Victory" scores={[]} primaryLabel="Go" onPrimary={vi.fn()} onClose={onClose} />);
    expect(screen.getByRole('dialog', { name: 'Match over' }).contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
