import type { PrimaryArea } from '../../presentation/surfacePresentation';
import { AREA_ACCENT } from './appPrimaryTabs';

/**
 * The two bottom mode bars (phone tab bar and Home mode row) show coloured labels and a thick accent underline at rest (the Home row
 * is the Dec 15 look; the coloured phone bar comes from the 2026-12-26 owner ruling). They read AREA_ACCENT, except Social, whose icon and underline are the steel accent and whose label is the primary
 * white text token. Top-nav accents are not affected (they read AREA_ACCENT directly).
 */
export const MODE_BAR_ACCENT: Record<PrimaryArea, string> = {
  ...AREA_ACCENT,
  social: 'var(--accent-steel)',
};

export function modeBarLabelColor(area: PrimaryArea): string {
  return area === 'social' ? 'var(--text-primary)' : MODE_BAR_ACCENT[area];
}
