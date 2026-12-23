import { useCallback, useRef } from 'react';

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Open dialogs, innermost last: only the innermost one traps Tab. */
const openDialogs: HTMLElement[] = [];

/**
 * The last element that had focus outside any modal. A dialog's own autoFocus runs before its effects, so `document.activeElement`
 * is already inside the dialog by then; this is what focus returns to on close.
 */
let lastOutside: HTMLElement | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (t instanceof HTMLElement && !t.closest('[aria-modal="true"]')) lastOutside = t;
  });
}

const focusables = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => {
    if (el.closest('[hidden],[inert]')) return false;
    const s = getComputedStyle(el);
    return s.display !== 'none' && s.visibility !== 'hidden';
  });

/**
 * Keyboard and screen-reader focus for a modal dialog: focus moves into it on open (unless a child already took it), Tab and Shift+Tab stay
 * inside while it is the innermost open dialog, and focus returns to what opened it on close. Escape stays with each dialog (some block it
 * while a request is in flight). Returns a callback ref for the element carrying role="dialog"; `active` false detaches it.
 */
export function useDialogFocus(active = true): (node: HTMLElement | null) => void {
  const teardown = useRef<(() => void) | null>(null);
  return useCallback((root: HTMLElement | null) => {
    teardown.current?.();
    teardown.current = null;
    if (!active || !root) return;
    const opener = lastOutside;
    openDialogs.push(root);
    if (!root.contains(document.activeElement)) {
      const items = focusables(root);
      const first = items.find((el) => el.matches('input,select,textarea')) ?? items[0];
      if (first) first.focus();
      else { root.tabIndex = -1; root.focus(); }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || openDialogs[openDialogs.length - 1] !== root) return;
      const items = focusables(root);
      if (items.length === 0) { e.preventDefault(); root.focus(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      const current = document.activeElement;
      if (!root.contains(current)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
      else if (e.shiftKey && current === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && current === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKeyDown);
    teardown.current = () => {
      document.removeEventListener('keydown', onKeyDown);
      const i = openDialogs.lastIndexOf(root);
      if (i >= 0) openDialogs.splice(i, 1);
      const a = document.activeElement;
      const lost = !a || a === document.body || root.contains(a) || !a.isConnected;
      if (lost && opener && opener.isConnected) opener.focus();
    };
  }, [active]);
}
