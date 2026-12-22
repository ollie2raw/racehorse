import { LegalLinks } from './LegalLinks';
import type { LegalMode } from './legalModes';

/** What Racehorse is, in one line (claims must hold on every screen the footer shows on: a test pins them). */
export const RACEHORSE_TAGLINE = 'Competitive dominoes. Race Fritz to 60. Free to play, no wagering.';

/** Shared quiet footer for Home and the legal/support reading pages. */
export function LegalFooter({ current, onNavigate, className }: {
  current?: LegalMode;
  onNavigate?: (mode: LegalMode) => void;
  className?: string;
}) {
  return (
    <footer className={['rh-site-footer', className].filter(Boolean).join(' ')}>
      <span className="rh-site-footer__tagline">{RACEHORSE_TAGLINE}</span>
      <span className="rh-site-footer__copyright">© 2026 Racehorse Dominoes</span>
      <LegalLinks current={current} onNavigate={onNavigate} />
    </footer>
  );
}
