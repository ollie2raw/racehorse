import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { RoomEmoteEvent } from '../multiplayer/protocol';
import { ROOM_REACTION_EMOTES, type RoomReactionEmote } from '../multiplayer/roomReactionEmotes';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { REPORT_CATEGORIES, type ReportCategory } from '../moderation/moderationTypes';
import './roomReactions.css';

type ReportTarget = { userId: string; username: string };

type Props = {
  feed: RoomEmoteEvent[];
  onSendEmote: (emote: RoomReactionEmote) => void;
  /** The human opponent, when there is one to report (never a bot or guest). */
  reportTarget?: ReportTarget | null;
  onReport?: (target: ReportTarget, category: ReportCategory) => Promise<{ error: string | null }>;
};

/** Sideways phones: the report choices leave the panel and become a centred modal. */
function isSidewaysPhone(): boolean {
  const { classList } = document.documentElement;
  return (classList.contains('rh-native') || classList.contains('rh-web-phone'))
    && window.matchMedia('(orientation: landscape) and (max-height: 500px)').matches;
}

type ReportStep = 'closed' | 'choosing' | 'sending' | 'sent' | 'failed';

/**
 * Match reactions: the six preset emotes and nothing else — there is no
 * free-text chat (App Store Guideline 1.2). The same popover is where a player
 * reports the opponent, so reporting needs no chat and adds no gameplay chrome.
 */
export function RoomReactions({ feed, onSendEmote, reportTarget, onReport }: Props) {
  const [open, setOpen] = useState(false);
  const [reportStep, setReportStep] = useState<ReportStep>('closed');
  /** Who the open report is about; kept if that player leaves meanwhile. */
  const [reported, setReported] = useState<ReportTarget | null>(null);
  const [centered, setCentered] = useState(false);
  /** Bumped whenever a report closes, so a late answer cannot reopen it. */
  const reportRun = useRef(0);
  const pillRef = useRef<HTMLButtonElement>(null);
  const reporting = open && reportStep !== 'closed';
  const modal = reporting && centered;
  const dialogFocusRef = useDialogFocus(modal);
  // Stable, so a re-render during play never re-runs the dialog's focus move.
  const setPop = useCallback((node: HTMLDivElement | null) => {
    popRef.current = node;
    dialogFocusRef(node);
  }, [dialogFocusRef]);

  // RR_CLOSE_HANDLERS_REFS
  const rootRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const startReport = () => {
    setReported(reportTarget ?? null);
    setCentered(isSidewaysPhone());
    setReportStep('choosing');
  };
  const endReport = () => {
    reportRun.current += 1;
    setReportStep('closed');
  };

  const last = feed.slice(-10);
  const canReport = Boolean(reportTarget && onReport);
  const popup = open ? (
    <div
      className={`rr-pop${modal ? ' rr-pop--centered' : ''}`}
      ref={setPop}
      role="dialog"
      aria-modal={modal || undefined}
      aria-label={modal ? `Report ${reported?.username}` : 'Match reactions'}
    >
      {reportStep === 'closed' ? (
        <>
          <div className="rr-feed">
            {last.length === 0 ? (
              <div className="rr-empty">No reactions yet.</div>
            ) : (
              last.map((m) => (
                <div key={m.id} className="rr-line">
                  <span className="rr-name">{m.from.username}</span>
                  <span className="rr-emote">{m.emote}</span>
                </div>
              ))
            )}
          </div>

          <div className="rr-emotes">
            {ROOM_REACTION_EMOTES.map((e) => (
              <button key={e} type="button" className="rr-emo" onClick={() => onSendEmote(e)}>
                {e}
              </button>
            ))}
          </div>

          {canReport && (
            <div className="rr-report-row">
              <button type="button" className="rr-report-link" onClick={startReport}>
                Report {reportTarget!.username}
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="rr-report" aria-live="polite">
          {reportStep === 'sent' ? (
            <p className="rr-report-note">Report sent. Thanks for letting us know.</p>
          ) : reportStep === 'failed' ? (
            <p className="rr-report-note">Couldn’t send the report. Try again later.</p>
          ) : (
            <>
              <p className="rr-report-note">Why are you reporting {reported?.username}?</p>
              {REPORT_CATEGORIES.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  className="rr-report-choice"
                  disabled={reportStep === 'sending'}
                  onClick={() => void submitReport(c.value)}
                >
                  {c.label}
                </button>
              ))}
            </>
          )}
          <button type="button" className="rr-report-link" onClick={endReport}>
            {reportStep === 'sent' || reportStep === 'failed' ? 'Done' : 'Cancel'}
          </button>
        </div>
      )}
    </div>
  ) : null;

  const wasModal = useRef(false);
  useEffect(() => {
    // The button that opened the report is gone by now, so focus goes back to the reactions button (unless the player moved it).
    if (wasModal.current && !modal && (document.activeElement ?? document.body) === document.body) pillRef.current?.focus({ preventScroll: true });
    wasModal.current = modal;
  }, [modal]);

  // RR_CLOSE_HANDLERS_EFFECT
  useEffect(() => {
    if (!open) return;

    // Both together: the match controls stay hidden for as long as a report is under way.
    const close = () => {
      setOpen(false);
      reportRun.current += 1;
      setReportStep('closed');
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') close();
    };

    const onPointerDown = (ev: PointerEvent) => {
      const t = ev.target as Node | null;
      const root = rootRef.current;
      const pop = popRef.current;
      if (!t || !root || !pop) return;
      // If click is outside both the button area (root) and the popover, close.
      if (!root.contains(t) && !pop.contains(t)) close();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  const toggleOpen = () => {
    setOpen((v) => !v);
    endReport();
  };

  const submitReport = async (category: ReportCategory) => {
    if (!reported || !onReport) return;
    const run = reportRun.current;
    setReportStep('sending');
    const result = await onReport(reported, category);
    if (run === reportRun.current) setReportStep(result.error ? 'failed' : 'sent');
  };

  return (
    <div className={`rr-root${modal ? ' rr-report-active' : ''}`} ref={rootRef}>
      <button
        ref={pillRef}
        type="button"
        className="rr-pill"
        aria-label="Open reactions"
        onClick={toggleOpen}
        title="Reactions"
      >
        💬
      </button>

      {popup && (modal ? createPortal(popup, document.body) : popup)}
    </div>
  );
}
