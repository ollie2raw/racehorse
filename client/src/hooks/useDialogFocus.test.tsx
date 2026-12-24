// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { Modal } from '../components/primitives/Modal';
import LeaveGameModal from '../components/LeaveGameModal';
import AuthModal from '../auth/AuthModal';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Opener({ children }: { children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>Open it</button>
      <Modal open={open} onClose={() => setOpen(false)} title="Thing">
        <button type="button">First</button>
        <button type="button">Last</button>
        {children}
      </Modal>
    </div>
  );
}

function Nested() {
  const [inner, setInner] = useState(false);
  const [outer, setOuter] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOuter(true)}>Open outer</button>
      <Modal open={outer} onClose={() => setOuter(false)} title="Outer">
        <button type="button" onClick={() => setInner(true)}>Open inner</button>
        <button type="button">Outer last</button>
        <Modal open={inner} onClose={() => setInner(false)} title="Inner">
          <button type="button">Inner only</button>
        </Modal>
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

  it('closing the inner dialog hands focus back to the button that opened it, not the page behind', () => {
    render(<Nested />);
    const outerOpener = screen.getByRole('button', { name: 'Open outer' });
    outerOpener.focus();
    fireEvent.click(outerOpener);
    const openInner = screen.getByRole('button', { name: 'Open inner' });
    openInner.focus();
    fireEvent.click(openInner);
    const inner = screen.getByRole('dialog', { name: 'Inner' });
    fireEvent.click(inner.querySelector<HTMLElement>('[aria-label="Close"]')!);
    expect(screen.queryByRole('dialog', { name: 'Inner' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Outer' })).toBeTruthy();
    expect(document.activeElement).toBe(openInner);
  });

  it('falls back to the dialog beneath when the opener is gone or disabled, and never throws', () => {
    render(<Nested />);
    const outerOpener = screen.getByRole('button', { name: 'Open outer' });
    outerOpener.focus();
    fireEvent.click(outerOpener);
    const openInner = screen.getByRole('button', { name: 'Open inner' });
    openInner.focus();
    fireEvent.click(openInner);
    (openInner as HTMLButtonElement).disabled = true;
    const inner = screen.getByRole('dialog', { name: 'Inner' });
    fireEvent.click(inner.querySelector<HTMLElement>('[aria-label="Close"]')!);
    const outer = screen.getByRole('dialog', { name: 'Outer' });
    expect(outer.closest('.rh-modal-backdrop')!.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(openInner);

    // The opener of the outer dialog is removed from the page: closing must not throw or leave focus on a detached node.
    outerOpener.remove();
    expect(() => fireEvent.keyDown(document, { key: 'Escape' })).not.toThrow();
    expect(document.contains(document.activeElement)).toBe(true);
  });

  it('a dialog with nothing focusable takes focus itself and Tab does not leave it', () => {
    render(<Modal open onClose={vi.fn()}>just text</Modal>);
    const backdrop = document.querySelector<HTMLElement>('.rh-modal-backdrop')!;
    expect(document.activeElement).toBe(backdrop);
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(backdrop);
  });

  it('survives StrictMode attaching the ref twice: focus is inside and still returns to the opener', () => {
    render(<StrictMode><Opener /></StrictMode>);
    const opener = screen.getByRole('button', { name: 'Open it' });
    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.activeElement).toBe(opener);
  });

  it('on a touch screen lands on the dialog, not a text field, so the keyboard does not pop up', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('coarse'), media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    render(<Opener><input aria-label="Name" /></Opener>);
    const opener = screen.getByRole('button', { name: 'Open it' });
    fireEvent.click(opener);
    expect(document.activeElement).toBe(document.querySelector('.rh-modal-backdrop'));
    expect(document.activeElement).not.toBe(screen.getByLabelText('Name'));
  });

  it('with a mouse or keyboard it lands on the first text field', () => {
    render(<Opener><input aria-label="Name" /></Opener>);
    fireEvent.click(screen.getByRole('button', { name: 'Open it' }));
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
  });

  it('skips hidden and inert controls when wrapping Tab', () => {
    render(<Opener><button type="button" hidden>Hidden last</button><input type="hidden" /></Opener>);
    fireEvent.click(screen.getByRole('button', { name: 'Open it' }));
    const last = screen.getByRole('button', { name: 'Last' });
    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
  });

  it('the leave-game confirmation takes focus on Cancel and Escape on it cancels', () => {
    const onCancel = vi.fn();
    render(<LeaveGameModal onCancel={onCancel} onLeave={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Leave game confirmation' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('the leave-game confirmation hands focus back to its opener when it goes away', () => {
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>Leave</button>
          {open && <LeaveGameModal onCancel={() => setOpen(false)} onLeave={() => setOpen(false)} />}
        </div>
      );
    }
    render(<Host />);
    const opener = screen.getByRole('button', { name: 'Leave' });
    opener.focus();
    fireEvent.click(opener);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('sign-in opens on the email field and keeps Tab inside', () => {
    render(
      <AuthModal open supabaseEnabled supabaseConfigError={null} onClose={vi.fn()} onSignIn={vi.fn()} onSignUp={vi.fn()} onResetPassword={vi.fn()} />,
    );
    const dialog = screen.getByRole('dialog', { name: 'Sign in' });
    expect((document.activeElement as HTMLInputElement).type).toBe('email');
    const close = screen.getByRole('button', { name: 'Close authentication modal' });
    close.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
    const toggle = screen.getByRole('button', { name: /Need an account/ });
    toggle.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(toggle);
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
