import { useState } from 'react';
import { Button, Modal } from '../components/primitives';
import type { PracticeLeaveResult } from './useMatchmaking';
import './quickMatchFritzOffer.css';

export type PracticeTier = 'rookie' | 'standard' | 'elite' | 'master';

/** All four tiers are selectable (owner decision); the default is Standard. Labels only: the tier ids are the ones Play vs Fritz uses. */
export const PRACTICE_TIERS: ReadonlyArray<{ id: PracticeTier; label: string; blurb: string }> = [
  { id: 'rookie', label: 'Rookie', blurb: 'Learning' },
  { id: 'standard', label: 'Standard', blurb: 'Balanced' },
  { id: 'elite', label: 'Elite', blurb: 'Competitive' },
  { id: 'master', label: 'Master', blurb: 'Expert' },
];
export const DEFAULT_PRACTICE_TIER: PracticeTier = 'standard';

/**
 * "Play Fritz instead (unrated)": shown by Quick Match when no opponent has been found (see fritzOfferTiming). Choosing a tier leaves the queue FIRST
 * (the parent confirms the leave with the server) and only then starts the practice game; if an opponent turned up meanwhile the match wins and this
 * closes. The practice game counts nowhere: no rating, streak, activity or Fritz record.
 */
export function QuickMatchFritzOffer({
  onConfirm,
  suspended,
}: {
  /** Leaves the queue and, when that is confirmed, starts the practice game. Resolves what happened. */
  onConfirm: (tier: PracticeTier) => Promise<PracticeLeaveResult>;
  /** An opponent was found: the offer steps aside. */
  suspended: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [tier, setTier] = useState<PracticeTier>(DEFAULT_PRACTICE_TIER);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setBusy(true);
    setError(null);
    const result = await onConfirm(tier);
    setBusy(false);
    if (result === 'failed') setError("Couldn't leave the queue. Try again, or keep searching.");
    else setOpen(false);
  };

  if (suspended) return null;
  return (
    <>
      <Button variant="secondary" size="sm" className="mm-fritz-offer__cta" onClick={() => setOpen(true)} data-ui="quick-match-fritz-offer">
        Play Fritz instead (unrated)
      </Button>
      <Modal open={open} onClose={() => (busy ? undefined : setOpen(false))} title="Practise against Fritz" maxWidth={420} panelClassName="mm-fritz-offer__panel">
        <p className="mm-fritz-offer__note">Still no opponent. This game is unrated: it does not change your rating, streak or stats.</p>
        <div className="mm-fritz-offer__tiers" role="radiogroup" aria-label="Fritz tier">
          {PRACTICE_TIERS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={tier === t.id}
              className={`mm-fritz-offer__tier${tier === t.id ? ' is-selected' : ''}`}
              disabled={busy}
              onClick={() => setTier(t.id)}
            >
              <span className="mm-fritz-offer__tier-name">{t.label}</span>
              <span className="mm-fritz-offer__tier-blurb">{t.blurb}</span>
            </button>
          ))}
        </div>
        {error ? <p className="mm-fritz-offer__error" role="alert">{error}</p> : null}
        <div className="mm-fritz-offer__actions">
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => setOpen(false)}>Keep searching</Button>
          <Button variant="tier-elite" size="sm" disabled={busy} onClick={() => void start()}>{busy ? 'Leaving the queue…' : 'Start practice'}</Button>
        </div>
      </Modal>
    </>
  );
}
