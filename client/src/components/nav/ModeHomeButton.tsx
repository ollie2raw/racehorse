/** Short landscape replaces the global header only on screens with this control. */
export function ModeHomeButton({ onHome }: { onHome: () => void }) {
  return (
    <button type="button" className="rh-mode-home" onClick={onHome}>
      <span className="rh-back-button"><span aria-hidden>←</span> Home</span>
    </button>
  );
}
