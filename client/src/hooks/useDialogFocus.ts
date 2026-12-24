import { useCallback, useRef } from 'react';

const FOCUSABLE = 'a[href],button:enabled,input:enabled,select:enabled,textarea:enabled,[tabindex]';
/** Open dialogs, innermost last: only the innermost traps Tab. */
const stack: HTMLElement[] = [];
/** The last focus move. A dialog's own autoFocus runs before its ref attaches, so this is how it still learns what had focus before. */
let moved: { to: EventTarget | null; from: EventTarget | null } | undefined;
if (typeof document !== 'undefined') document.addEventListener('focusin', (e) => (moved = { to: e.target, from: e.relatedTarget }));

const focus = (el: HTMLElement) => el.focus({ preventScroll: true });
const tabbable = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLElement>('*')).filter((el) => el.matches(FOCUSABLE) && el.tabIndex >= 0 && (el as HTMLInputElement).type !== 'hidden' && !el.closest('[hidden],[inert]') && (el.checkVisibility?.() ?? true));

/**
 * Modal dialog focus: moves into the dialog on open (unless a child already has it), keeps Tab and Shift+Tab inside the innermost open
 * dialog, and returns focus to what opened it on close (or to the dialog beneath it if that is gone). On a touch screen it lands on the dialog
 * itself, not a text field, so the keyboard does not pop up. Escape stays with each dialog. Returns a callback ref for the element with
 * role="dialog"; `active` false detaches it.
 */
export function useDialogFocus(active = true): (node: HTMLElement | null) => void {
  const off = useRef<() => void>(undefined);
  return useCallback((root: HTMLElement | null) => {
    off.current?.();
    off.current = undefined;
    if (!active || !root) return;
    const a = document.activeElement;
    const from = (root.contains(a) ? (moved?.to === a ? moved.from : null) : a) as HTMLElement | null;
    stack.push(root);
    // The root takes focus only when nothing inside can; the browser's own :focus-visible rule decides whether a ring shows (keyboard yes, tap no).
    if (!root.hasAttribute('tabindex')) root.tabIndex = -1;
    if (!root.contains(a)) {
      const items = tabbable(root);
      const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
      focus((!touch && (items.find((el) => el.matches('input,select,textarea')) ?? items[0])) || root);
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || stack[stack.length - 1] !== root) return;
      const items = tabbable(root);
      const back = e.shiftKey;
      const now = document.activeElement;
      if (!root.contains(now) || now === items[back ? 0 : items.length - 1]) {
        e.preventDefault();
        focus(items[back ? items.length - 1 : 0] ?? root);
      }
    };
    document.addEventListener('keydown', onKey);
    off.current = () => {
      document.removeEventListener('keydown', onKey);
      stack.splice(stack.lastIndexOf(root), 1);
      const now = document.activeElement;
      if (!now || now === document.body || root.contains(now)) {
        // focus() on a hidden or disabled node does nothing, so try the next candidate until one takes it.
        for (const el of [from, stack[stack.length - 1]]) {
          if (!el?.isConnected) continue;
          focus(el);
          if (document.activeElement === el) break;
        }
      }
    };
  }, [active]);
}
