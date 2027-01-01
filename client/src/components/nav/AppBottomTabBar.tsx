import type { CSSProperties } from 'react';
import type { AppMode } from '../../types';
import type { PrimaryArea } from '../../presentation/surfacePresentation';
import { BOTTOM_BAR_TABS } from './appPrimaryTabs';
import { MODE_BAR_ACCENT, modeBarLabelColor } from './modeBarAccent';
import './AppBottomTabBar.css';

interface AppBottomTabBarProps {
  primaryArea: PrimaryArea | null;
  onNavigate?: (mode: AppMode) => void;
}

function TabIcon({ label, color }: { label: string; color: string }) {
  const stroke = color;
  switch (label) {
    case 'Multiplayer':
      return (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="9" cy="7" r="4" stroke={stroke} strokeWidth="1.8" />
          <path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 'Single Player':
      return (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M12 2l2.5 6.5L21.5 9.5 16.5 14.5 18 21.5 12 18 6 21.5 7.5 14.5 2.5 9.5 9.5 8.5 12 2z" stroke={stroke} strokeWidth="1.8" strokeLinejoin="round" />
        </svg>
      );
    case 'Tournament':
      return (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M8 21h8M12 17v4M7 4h10v4a5 5 0 0 1-10 0V4z" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 'Social':
      return (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" stroke={stroke} strokeWidth="1.8" strokeLinejoin="round" />
        </svg>
      );
    case 'Learn':
      return (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
          <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" stroke={stroke} strokeWidth="1.8" />
        </svg>
      );
    default:
      return null;
  }
}

export function AppBottomTabBar({
  primaryArea,
  onNavigate,
}: AppBottomTabBarProps) {
  /* The presentation owner mounts this only for Hub chrome; CSS selects compact shell. */
  return (
    <nav
      className="rh-bottom-tab-bar"
      aria-label="Primary sections"
    >
      <div
        className="rh-bottom-tab-bar__inner"
        style={{ '--rh-tab-count': BOTTOM_BAR_TABS.length } as CSSProperties}
      >
        {BOTTOM_BAR_TABS.map((tab) => {
          const isActive = primaryArea === tab.area;
          // Every tab carries its area accent (AREA_ACCENT, except Social which is steel here: see modeBarAccent.ts); the active one also glows.
          const accent = MODE_BAR_ACCENT[tab.area];

          return (
            <button
              key={tab.label}
              type="button"
              className={`rh-bottom-tab${isActive ? ' is-active' : ''}`}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onNavigate?.(tab.mode)}
              style={{ '--rh-tab-color': accent, '--rh-tab-label': modeBarLabelColor(tab.area) } as CSSProperties}
            >
              <span className="rh-bottom-tab__icon">
                <TabIcon label={tab.label} color="currentColor" />
              </span>
              <span className="rh-bottom-tab__label">
                {tab.shortLabel}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
