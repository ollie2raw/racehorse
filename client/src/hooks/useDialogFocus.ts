import { useCallback, useRef } from 'react';

const FOCUSABLE = 'a[href],button:enabled,input:enabled,select:enabled,textarea:enabled,[tabindex]';
/** Open dialogs, innermost last: only the innermost traps Tab. */
const stack: HTMLElement[] = [];
/** Last focused element outside any modal (a dialog's autoFocus runs before its effects, so activeElement is already inside by then). */
let opener: HTMLElement | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (e) => {
    const t = e.target as HTMLElement;
    if (!t.closest('[aria-modal]')) opener = t;
  });
}

const tabbable = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.tabIndex >= 0 && getComputedStyle(el).display !== 'none');

/**
 * Modal dialog focus: moves into the dialog on open (unless a child already has it; a text field wins), keeps Tab and Shift+Tab inside the
 * innermost open dialog, and returns focus to what opened it on close. Escape stays with each dialog. Returns a callback ref for the
 * element with role="dialog"; `active` false detaches it.
 */
export function useDialogFocus(active = true): (node: HTMLElement | null) => void {
  const off = useRef<() => void>(undefined);
  return useCallback((root: HTMLElement | null) => {
    off.current?.();
    off.current = undefined;
    if (!active || !root) return;
    const from = opener;
    stack.push(root);
    const first = tabbable(root);
    if (!root.contains(document.activeElement)) (first.find((el) => el.matches('input,select,textarea')) ?? first[0] ?? root).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || stack[stack.length - 1] !== root) return;
      const items = tabbable(root);
      const back = e.shiftKey;
      const a = document.activeElement;
      if (!root.contains(a) || a === items[back ? 0 : items.length - 1]) {
        e.preventDefault();
        (items[back ? items.length - 1 : 0] ?? root).focus();
      }
    };
    document.addEventListener('keydown', onKey);
    off.current = () => {
      document.removeEventListener('keydown', onKey);
      stack.splice(stack.lastIndexOf(root), 1);
      const a = document.activeElement;
      if ((!a || a === document.body || root.contains(a)) && from?.isConnected) from.focus();
    };
  }, [active]);
}
