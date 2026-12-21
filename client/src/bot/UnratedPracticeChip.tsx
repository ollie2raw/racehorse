import './unratedPracticeChip.css';

/** Shown for the whole of an unrated Fritz practice game started from Quick Match (docs/quick-match-fritz-backfill-design.md). Text, not colour alone. */
export function UnratedPracticeChip() {
  return (
    <div className="rh-unrated-practice-chip" role="status" data-ui="unrated-practice-chip">
      Unrated practice · counts nowhere
    </div>
  );
}
