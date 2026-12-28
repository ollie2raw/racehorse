import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { LegalLink } from '../legal/LegalLinks';
import { trackFunnel } from '../onboardingFunnel/trackFunnel';
import type { LegalMode } from '../legal/legalModes';
import { PASSWORD_RESET_SENT_MESSAGE } from './authErrors';
import { useKeyboardViewport } from './useKeyboardViewport';
import './authModal.css';

const AUTH_MODAL_SUBMIT_TIMEOUT_MS = 16000;

interface AuthModalProps {
  open: boolean;
  supabaseEnabled: boolean;
  supabaseConfigError: string | null;
  onClose: () => void;
  onSignIn: (email: string, password: string) => Promise<{ error: string | null; message?: string | null }>;
  onSignUp: (
    email: string,
    password: string,
    username?: string,
  ) => Promise<{ error: string | null; message?: string | null; pendingVerification?: boolean }>;
  onResetPassword: (email: string) => Promise<{ error: string | null; message?: string | null }>;
  /** Opens a legal page in-app (the modal closes first). Without it the links navigate normally. */
  onOpenLegal?: (mode: LegalMode) => void;
  /**
   * The visitor is playing as a guest (docs/guest-play-design.md). The dialog then opens on "Create account", which keeps
   * the games they have played, and says plainly that signing in to an existing account replaces the guest session.
   */
  isGuest?: boolean;
}

export default function AuthModal({
  open,
  supabaseEnabled,
  supabaseConfigError,
  onClose,
  onSignIn,
  onSignUp,
  onResetPassword,
  onOpenLegal,
  isGuest = false,
}: AuthModalProps) {
  const [mode, setMode] = useState<'signin' | 'signup' | 'verify'>('signin');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);
  const overlayPointerDownOnBackdrop = useRef(false);

  const resetFormState = () => {
    setSubmitting(false);
    setError(null);
    setNotice(null);
    setResetSent(false);
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- resets the form when the modal opens or switches mode (a key-remount refactor is the cleaner fix — see plan doc)
    resetFormState();
  }, [open, mode]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a guest opens on "Create account" (it keeps their games); the modal stays mounted between opens, so this has to follow `open`
    if (open && isGuest) setMode('signup');
  }, [open, isGuest]);

  useEffect(() => {
    if (!open || !submitting) return;
    const timeoutId = window.setTimeout(() => {
      setSubmitting(false);
      setError('Request timed out. Check your connection and try again.');
    }, AUTH_MODAL_SUBMIT_TIMEOUT_MS);
    return () => window.clearTimeout(timeoutId);
  }, [open, submitting]);

  const handleClose = useCallback(() => {
    resetFormState();
    setMode('signin');
    onClose();
  }, [onClose]);

  const openLegal = onOpenLegal
    ? (legalMode: LegalMode) => {
        handleClose();
        onOpenLegal(legalMode);
      }
    : undefined;

  const handleOverlayPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    overlayPointerDownOnBackdrop.current = e.target === e.currentTarget;
  };

  const handleOverlayClick = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget && overlayPointerDownOnBackdrop.current) {
      handleClose();
    }
    overlayPointerDownOnBackdrop.current = false;
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) handleClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, handleClose]);

  const dialogRef = useDialogFocus(open);
  const keyboard = useKeyboardViewport(open);
  // With a keyboard up the dialog fits the visible area; if the card is still taller than that, keep the submit button in view.
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const card = cardRef.current;
    const submitButton = card?.querySelector<HTMLElement>('.auth-modal-submit');
    if (!keyboard || !submitButton || !card) return;
    const hidden = submitButton.getBoundingClientRect().bottom + 8 - card.getBoundingClientRect().bottom;
    if (hidden > 0) card.scrollTop += hidden;
  }, [keyboard, mode, error, notice]);
  const canSubmit = useMemo(() => {
    if (!supabaseEnabled) return false;
    if (submitting) return false;
    if (mode === 'signup' && username.trim().length === 0) return false;
    return email.trim().length > 0 && password.length >= 6;
  }, [supabaseEnabled, submitting, mode, username, email, password]);

  if (!open) return null;

  const submit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);

    try {
      if (mode === 'signup') trackFunnel('onb_signup_submitted', { from_guest: !!isGuest });
      const result =
        mode === 'signin'
          ? await onSignIn(email.trim(), password)
          : await onSignUp(email.trim(), password, username.trim() || undefined);

      if (result.error) {
        setError(result.error);
        return;
      }

      if (mode === 'signup') {
        trackFunnel('onb_signup_completed', {
          from_guest: !!isGuest,
          verification_pending: 'pendingVerification' in result && !!result.pendingVerification,
        });
      }

      if ('pendingVerification' in result && result.pendingVerification) {
        setNotice(
          result.message ??
            `Check your email — we sent a confirmation link to ${email.trim()}. Click it to activate your account.`,
        );
        setMode('verify');
        return;
      }

      if (result.message) {
        setNotice(result.message);
      }

      handleClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'verify' ? 'Verify email' : mode === 'signup' ? 'Create account' : 'Sign in'}
      onPointerDown={handleOverlayPointerDown}
      onClick={handleOverlayClick}
      className="auth-modal-overlay auth-modal-overlay--account"
      data-keyboard={keyboard ? 'up' : undefined}
      style={keyboard ? { top: keyboard.top, height: keyboard.height, bottom: 'auto' } : undefined}
    >
      <div
        ref={cardRef}
        className={`auth-modal-card${mode === 'signup' ? ' auth-modal-card--wide' : ''}`}
      >
        <div className="auth-modal-head">
          <p className="auth-modal-label">Account</p>
          <button type="button" className="auth-modal-close" onClick={handleClose} aria-label="Close authentication modal">
            ×
          </button>
        </div>

        <h3 className="auth-modal-title">
          {mode === 'verify' ? 'Check your email' : mode === 'signup' ? 'Create account' : 'Sign in'}
        </h3>
        <p className="auth-modal-subtitle">
          {mode === 'verify'
            ? 'Finish account setup from your inbox.'
            : mode === 'signin'
              ? isGuest
                ? 'Signing in replaces your guest session. Games you played as a guest stay with it.'
                : 'Track your rating, friends, streaks, and leaderboard results.'
              : isGuest
                ? 'Create a free account and keep the games you have played.'
                : 'Create a free account to track your stats and compete on the leaderboard.'}
        </p>

        {!supabaseEnabled && (
          <p className="auth-inline-error">{supabaseConfigError ?? 'Sign-in is unavailable right now.'}</p>
        )}

        {mode === 'verify' ? (
          <div className="auth-modal-verify">
            <p className="auth-modal-verify-message">
              {notice ??
                `Check your email — we sent a confirmation link to ${email.trim()}. Click it to activate your account.`}
            </p>
            <button
              type="button"
              className="auth-modal-submit"
              onClick={async () => {
                if (submitting) return;
                setSubmitting(true);
                setError(null);
                setNotice(null);
                try {
                  const result = await onSignUp(email.trim(), password, username.trim() || undefined);
                  if (result.error) {
                    setError(result.error);
                    return;
                  }
                  setNotice(
                    result.message ??
                      `Check your email — we sent a confirmation link to ${email.trim()}. Click it to activate your account.`,
                  );
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Unable to resend confirmation email.');
                } finally {
                  setSubmitting(false);
                }
              }}
              disabled={submitting || !supabaseEnabled}
            >
              {submitting ? 'Please wait...' : 'Resend Email'}
            </button>

            <button
              type="button"
              className="auth-modal-toggle auth-modal-back-link"
              onClick={() => {
                setMode('signin');
                setError(null);
                setNotice(null);
              }}
            >
              Back to Sign In
            </button>
          </div>
        ) : (
          <form
            className="auth-modal-form"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <div className="auth-modal-fields">
              {mode === 'signup' && (
                <label className="auth-modal-field">
                  <span className="auth-modal-field-label">Username</span>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="your_username"
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="next"
                    className="auth-modal-input"
                  />
                </label>
              )}

              <label className="auth-modal-field">
                <span className="auth-modal-field-label">Email</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
                  className="auth-modal-input"
                />
              </label>

              <label className="auth-modal-field">
                <span className="auth-modal-field-label">Password</span>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                  className="auth-modal-input"
                />
              </label>
              {mode === 'signin' && (
                <button
                  type="button"
                  className="auth-modal-forgot"
                  disabled={submitting || resetSent}
                  onClick={async () => {
                    if (!email.trim()) {
                      setError('Enter your email above first.');
                      return;
                    }
                    setSubmitting(true);
                    setError(null);
                    const result = await onResetPassword(email.trim());
                    setSubmitting(false);
                    if (result.error) {
                      setError(result.error);
                    } else {
                      setResetSent(true);
                      setError(null);
                      setNotice(result.message ?? PASSWORD_RESET_SENT_MESSAGE);
                    }
                  }}
                >
                  {resetSent ? '✓ Reset email sent' : 'Forgot password?'}
                </button>
              )}
            </div>

            {error && <p className="auth-inline-error">{error}</p>}
            {notice && !error && <p className="auth-inline-success">{notice}</p>}

            <button type="submit" className="auth-modal-submit" disabled={!canSubmit}>
              {submitting ? 'Please wait...' : mode === 'signin' ? 'Sign in' : 'Create account'}
            </button>

            {mode === 'signup' && (
              <p className="auth-modal-legal">
                By creating an account you agree to the{' '}
                <LegalLink mode="terms" onNavigate={openLegal}>Terms</LegalLink> and{' '}
                <LegalLink mode="privacy" onNavigate={openLegal}>Privacy Policy</LegalLink>.
              </p>
            )}
          </form>
        )}

        {mode !== 'verify' && (
          <button type="button" className="auth-modal-toggle" onClick={() => setMode((prev) => (prev === 'signin' ? 'signup' : 'signin'))}>
            {mode === 'signin' ? (
              <>
                Need an account? <span>Create one</span>
              </>
            ) : (
              <>
                Already have an account? <span>Sign in</span>
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
}
