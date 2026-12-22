/** Hub-shaped placeholder for lazy hub routes: nav bar, heading and card blocks sized like the loaded hub. */
const BLOCKS = ['nav', 'title', 'card', 'card', 'card'];

export function HubSkeleton() {
  return (
    <div className="rh-hub-skeleton" aria-busy="true">
      <span role="status" className="rh-hs-sr">Loading</span>
      {BLOCKS.map((k, i) => (
        <div key={i} className={`rh-skeleton rh-hs-${k}`} />
      ))}
    </div>
  );
}
