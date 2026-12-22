import { LegalLinks } from './LegalLinks';
import type { LegalMode } from './legalModes';

/** What Racehorse is, in one line. Must stay identical to the signed-out Home hero (a test pins it). */
export const RACEHORSE_TAGLINE = 'Competitive dominoes. Race Fritz to 60. Free, no account needed to play solo.';

/** Shared quiet footer for Home and the legal/support reading pages. */
export function LegalFooter({ current, onNavigate, className }: {
  current?: LegalMode;
  onNavigate?: (mode: LegalMode) => void;
  className?: string;
}) {
  return (
    <footer className={['rh-site-footer', className].filter(Boolean).join(' ')}>
      <span className="rh-site-footer__tagline">{RACEHORSE_TAGLINE}</span>
      <LegalLinks current={current} onNavigate={onNavigate} />
    </footer>
  );
}
