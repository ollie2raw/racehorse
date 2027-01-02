import type { ReactNode } from 'react';
import type { Status } from './settingsAction';

/** One settings panel. Every panel is the same neutral card; blue is the one accent, and red is kept for the delete button. */
export function SettingsSection({
  eyebrow,
  title,
  area,
  children,
}: {
  eyebrow: string;
  title: string;
  /** Where the card sits once the page is a grid. */
  area: 'signin' | 'handle' | 'character' | 'email' | 'password' | 'preferences' | 'danger' | 'legal';
  children: ReactNode;
}) {
  return (
    <section className={`rh-settings-section rh-settings-section--${area}`}>
      <p className="rh-settings-section-eyebrow">{eyebrow}</p>
      <h2 className="rh-settings-section-title">{title}</h2>
      {children}
    </section>
  );
}

export function StatusLine({ status }: { status: Status }) {
  if (status.error) return <p className="rh-settings-error" role="alert">{status.error}</p>;
  if (status.message) return <p className="rh-settings-success" role="status">{status.message}</p>;
  return null;
}
