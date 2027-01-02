import { Fragment, useEffect, useState, type ReactNode } from 'react';
import './daily-loading.css';

const DAILY = {
  fritz: {
    eyebrow: 'DAILY FRITZ',
    title: 'Preparing today’s set',
    subtitle: 'Best of 3 against Fritz, with the same deals for everyone.',
    steps: ['1 Game one', '2 Game two', '3 Decider'],
  },
  rush: {
    eyebrow: 'PUZZLE RUSH',
    title: 'Preparing today’s puzzles',
    subtitle: 'Beat the clock. Solve as many as you can.',
    steps: ['1 Warm-Up', '2 Building', '3 Master'],
  },
} as const;

/** The loading screen of the two dailies, shown from the moment the page opens (its code may still be downloading) until it is ready.
    Daily Fritz passes its own words when the server is slow or the load failed. */
export function DailyLoadingScreen({ daily, onBack, title, subtitle, busy = true, failed = false, children }: {
  daily: keyof typeof DAILY;
  onBack: () => void;
  title?: string;
  subtitle?: string;
  busy?: boolean;
  failed?: boolean;
  children?: ReactNode;
}) {
  const copy = DAILY[daily];
  const [activeStep, setActiveStep] = useState(0);

  useEffect(() => {
    if (failed) return undefined;
    const timer = window.setInterval(() => setActiveStep((prev) => (prev + 1) % 3), 1400);
    return () => window.clearInterval(timer);
  }, [failed]);

  return (
    <div className={`df-fritz-loading-root${daily === 'rush' ? ' df-fritz-loading-root--rush' : ''}`}>
      <div className="df-fritz-loading-shell">
        <button type="button" className="df-fritz-loading-back rh-back-button" data-rh-parent-back onClick={onBack}>
          <span className="df-fritz-loading-back-icon">←</span>
          <span>Back to Home</span>
        </button>

        <main className="df-fritz-loading-main">
          <div className="df-fritz-loading-lockup" role="status" aria-live="polite" aria-busy={busy}>
            <div className="df-fritz-loading-eyebrow">
              <span className="df-fritz-loading-dot" aria-hidden />
              {copy.eyebrow}
            </div>
            <h1 className="df-fritz-loading-title">{title ?? copy.title}</h1>
            <p className="df-fritz-loading-subtitle">{subtitle ?? copy.subtitle}</p>

            {!failed ? (
              <div className="df-fritz-loading-steps">
                {copy.steps.map((label, index) => (
                  <Fragment key={label}>
                    {index > 0 ? <div className="df-fritz-loading-step-connector" aria-hidden /> : null}
                    <div className="df-fritz-loading-step">
                      <div className={`df-fritz-loading-chip${activeStep === index ? ' is-active' : ''}`} />
                      <span className={`df-fritz-loading-step-label${activeStep === index ? ' is-active' : ''}`}>{label}</span>
                    </div>
                  </Fragment>
                ))}
              </div>
            ) : null}

            {children}
          </div>
        </main>
      </div>
    </div>
  );
}

export default DailyLoadingScreen;
