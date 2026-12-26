/**
 * The app toast, inside a polite live region that is mounted before its text changes (a region that mounts together with its text may not
 * be announced). The region is a 0x0 box (see toast.css) and the `.toast` box keeps its own fixed positioning, so nothing visual moves.
 */
export function ToastLiveRegion({ toast }: { toast: string }) {
  return (
    <div className="rh-toast-live" role="status" aria-live="polite" aria-atomic="true">
      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  );
}
