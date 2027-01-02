import { useId, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { Button } from '../components/primitives';
import { GlobalNav } from '../components/GlobalNav';
import { resolvePasswordChange } from '../auth/passwordChange';
import { useMutePreference } from '../utils/useMutePreference';
import { useGameSpeedPreference } from '../utils/useGameSpeedPreference';
import { useHapticsPreference } from '../utils/useHapticsPreference';
import { hapticsSupported } from '../utils/haptics';
import type { UserProfile } from '../auth/useAuth';
import type { AppMode } from '../types';
import { LegalLink } from '../legal/LegalLinks';
import type { LegalMode } from '../legal/legalModes';
import './settingsScreen.css';
import { isGuestUser } from '../auth/guestSession';

/** What every account mutation on this page returns. */
export type SettingsMutationResult = { error: string | null; message?: string | null };

export interface SettingsScreenProps {
  authUser: User | null;
  authProfile?: UserProfile | null;
  onNavigate?: (mode: AppMode) => void;
  onOpenAuth?: () => void;
  onSignOut?: () => void;
  onSaveUsername?: (username: string) => Promise<SettingsMutationResult>;
  onUpdatePassword?: (password: string) => Promise<SettingsMutationResult>;
  onUpdateEmail?: (email: string) => Promise<SettingsMutationResult>;
  /** Resolves only on failure — a success unmounts this screen. */
  onDeleteAccount?: (confirmation: string) => Promise<SettingsMutationResult>;
}

type Status = { error: string | null; message: string | null };

const IDLE: Status = { error: null, message: null };

/** One section's pending flag and its error/confirmation line. */
function useSettingsAction() {
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);

  async function run(
    action: (() => Promise<SettingsMutationResult>) | undefined,
    onSuccess?: () => void,
  ) {
    if (!action || pending) return;
    setPending(true);
    setStatus(IDLE);
    try {
      const result = await action();
      if (result.error) setStatus({ error: result.error, message: null });
      else {
        setStatus({ error: null, message: result.message ?? 'Saved.' });
        onSuccess?.();
      }
    } catch (err) {
      setStatus({
        error: err instanceof Error ? err.message : 'Something went wrong. Try again.',
        message: null,
      });
    } finally {
      setPending(false);
    }
  }

  return { pending, status, setStatus, run };
}

/** One settings panel. Every panel is the same neutral card; blue is the one accent, and red is kept for the delete button. */
function SettingsSection({
  eyebrow,
  title,
  area,
  children,
}: {
  eyebrow: string;
  title: string;
  /** Where the card sits once the page is a grid. */
  area: 'signin' | 'handle' | 'email' | 'password' | 'preferences' | 'danger' | 'legal';
  children: React.ReactNode;
}) {
  return (
    <section className={`rh-settings-section rh-settings-section--${area}`}>
      <p className="rh-settings-section-eyebrow">{eyebrow}</p>
      <h2 className="rh-settings-section-title">{title}</h2>
      {children}
    </section>
  );
}

function StatusLine({ status }: { status: Status }) {
  if (status.error) return <p className="rh-settings-error" role="alert">{status.error}</p>;
  if (status.message) return <p className="rh-settings-success" role="status">{status.message}</p>;
  return null;
}

function UsernameSection({
  currentUsername,
  onSaveUsername,
}: {
  currentUsername: string;
  onSaveUsername?: (username: string) => Promise<SettingsMutationResult>;
}) {
  const id = useId();
  const [username, setUsername] = useState(currentUsername);
  const { pending, status, run } = useSettingsAction();

  return (
    <SettingsSection eyebrow="Identity" title="Handle" area="handle">
      <p className="rh-settings-section-note">
        This name appears on leaderboards, friends lists, and match results.
      </p>
      <label className="rh-settings-field" htmlFor={id}>
        <span className="rh-settings-field-label">Username</span>
        <input
          id={id}
          type="text"
          className="rh-settings-input"
          value={username}
          autoComplete="username"
          disabled={pending}
          onChange={(event) => setUsername(event.target.value)}
        />
      </label>
      <StatusLine status={status} />
      <Button
        variant="primary"
        aria-label={pending ? undefined : 'Save username'}
        disabled={pending}
        onClick={() => void run(() => onSaveUsername!(username))}
      >
        {pending ? 'Saving…' : 'Save'}
      </Button>
    </SettingsSection>
  );
}

function PasswordSection({
  onUpdatePassword,
}: {
  onUpdatePassword?: (password: string) => Promise<SettingsMutationResult>;
}) {
  const id = useId();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const { pending, status, setStatus, run } = useSettingsAction();

  function submit() {
    const resolved = resolvePasswordChange(password, confirmPassword);
    if ('error' in resolved) {
      setStatus({ error: resolved.error, message: null });
      return;
    }
    void run(() => onUpdatePassword!(resolved.password), () => {
      setPassword('');
      setConfirmPassword('');
    });
  }

  return (
    <SettingsSection eyebrow="Sign-in" title="Password" area="password">
      <p className="rh-settings-section-note">
        Change it here while you are signed in. The emailed reset link is for when you cannot.
      </p>
      <label className="rh-settings-field" htmlFor={`${id}-new`}>
        <span className="rh-settings-field-label">New password</span>
        <input
          id={`${id}-new`}
          type="password"
          className="rh-settings-input"
          value={password}
          autoComplete="new-password"
          disabled={pending}
          onChange={(event) => setPassword(event.target.value)}
        />
      </label>
      <label className="rh-settings-field" htmlFor={`${id}-confirm`}>
        <span className="rh-settings-field-label">Confirm new password</span>
        <input
          id={`${id}-confirm`}
          type="password"
          className="rh-settings-input"
          value={confirmPassword}
          autoComplete="new-password"
          disabled={pending}
          onChange={(event) => setConfirmPassword(event.target.value)}
        />
      </label>
      <StatusLine status={status} />
      <Button variant="primary" disabled={pending} onClick={submit}>
        {pending ? 'Saving…' : 'Update password'}
      </Button>
    </SettingsSection>
  );
}

function EmailSection({
  currentEmail,
  onUpdateEmail,
}: {
  currentEmail: string | null;
  onUpdateEmail?: (email: string) => Promise<SettingsMutationResult>;
  /** Resolves only on failure — a success unmounts this screen. */
  onDeleteAccount?: (confirmation: string) => Promise<SettingsMutationResult>;
}) {
  const id = useId();
  const [email, setEmail] = useState('');
  const { pending, status, run } = useSettingsAction();

  return (
    <SettingsSection eyebrow="Sign-in" title="Email" area="email">
      <p className="rh-settings-section-note">
        {currentEmail
          ? <>Signed in as <span className="rh-settings-current-email">{currentEmail}</span>.</>
          : 'No email on this account yet.'}
      </p>
      <label className="rh-settings-field" htmlFor={id}>
        <span className="rh-settings-field-label">New email</span>
        <input
          id={id}
          type="email"
          className="rh-settings-input"
          value={email}
          autoComplete="email"
          disabled={pending}
          onChange={(event) => setEmail(event.target.value)}
        />
      </label>
      <StatusLine status={status} />
      <Button
        variant="primary"
        aria-label={pending ? undefined : 'Change email'}
        disabled={pending}
        onClick={() => void run(() => onUpdateEmail!(email), () => setEmail(''))}
      >
        {pending ? 'Sending…' : 'Change'}
      </Button>
    </SettingsSection>
  );
}

function DangerZoneSection({
  username,
  guest,
  onDeleteAccount,
}: {
  username: string;
  /** A guest has no handle they have ever seen, so they confirm with a short word (the server checks it too). */
  guest: boolean;
  onDeleteAccount?: (confirmation: string) => Promise<SettingsMutationResult>;
}) {
  const id = useId();
  const [confirming, setConfirming] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const { pending, status, run } = useSettingsAction();

  const typed = confirmation.trim().toLowerCase();
  // A guest who has just signed up can still look like a guest here until the session refreshes, while the server already wants their username.
  const matches = typed.length > 0 && (typed === username.trim().toLowerCase() || (guest && typed === 'delete'));

  return (
    <SettingsSection eyebrow="Irreversible" title="Delete account" area="danger">
      <p className="rh-settings-section-note">
        {guest
          ? 'This erases your guest session and the games you played on it. It cannot be undone.'
          : 'This erases your profile, your handle, your friends, and your rating history. It cannot be undone, and the handle becomes available for someone else to take.'}
      </p>
      <p className="rh-settings-section-note">
        What stays: game results against other players (without your name) and records our analytics and error tools hold. See the Privacy Policy.
      </p>

      {confirming ? (
        <>
          <label className="rh-settings-field" htmlFor={id}>
            <span className="rh-settings-field-label">
              {guest ? 'Type DELETE to confirm' : `Type your username (${username}) to confirm`}
            </span>
            <input
              id={id}
              type="text"
              className="rh-settings-input"
              value={confirmation}
              autoComplete="off"
              disabled={pending}
              onChange={(event) => setConfirmation(event.target.value)}
            />
          </label>
          <StatusLine status={status} />
          <div className="rh-settings-actions">
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() => {
                setConfirming(false);
                setConfirmation('');
              }}
            >
              Cancel
            </Button>
            <Button
              variant="outline"
              className="rh-settings-danger-button"
              disabled={!matches || pending}
              onClick={() => void run(() => onDeleteAccount!(confirmation.trim()))}
            >
              {pending ? 'Deleting…' : status.error ? 'Try again' : 'Delete my account'}
            </Button>
          </div>
        </>
      ) : (
        <Button
          variant="outline"
          className="rh-settings-danger-button"
          onClick={() => setConfirming(true)}
        >
          Delete account
        </Button>
      )}
    </SettingsSection>
  );
}

function PreferencesSection() {
  const [isMuted, setIsMuted] = useMutePreference();
  const soundOn = !isMuted;
  const [gameSpeed, setGameSpeed] = useGameSpeedPreference();
  const fastOn = gameSpeed === 'fast';
  const [hapticsOn, setHapticsOn] = useHapticsPreference();

  return (
    <SettingsSection eyebrow="Game" title="Preferences" area="preferences">
      <div className="rh-settings-toggle-row">
        <span className="rh-settings-toggle-copy">
          <span className="rh-settings-toggle-label">Sound</span>
          <span className="rh-settings-section-note">
            Tile placement, scoring, and end-of-hand audio, in every mode.
          </span>
        </span>
        <Button
          variant={soundOn ? 'tier-standard' : 'outline'}
          size="sm"
          role="switch"
          aria-checked={soundOn}
          aria-label="Sound"
          className="rh-settings-toggle"
          onClick={() => setIsMuted((prev) => !prev)}
        >
          {soundOn ? 'On' : 'Off'}
        </Button>
      </div>
      <div className="rh-settings-toggle-row">
        <span className="rh-settings-toggle-copy">
          <span className="rh-settings-toggle-label">Fast Fritz</span>
          <span className="rh-settings-section-note">
            Shorter pauses while Fritz thinks, plays and draws in Play vs Fritz. Daily Fritz keeps its standard pace.
          </span>
        </span>
        <Button
          variant={fastOn ? 'tier-standard' : 'outline'}
          size="sm"
          role="switch"
          aria-checked={fastOn}
          aria-label="Fast Fritz"
          className="rh-settings-toggle"
          onClick={() => setGameSpeed(fastOn ? 'normal' : 'fast')}
        >
          {fastOn ? 'On' : 'Off'}
        </Button>
      </div>
      {/* The app only: the web has no haptics (see utils/haptics.ts), so a switch there would do nothing. */}
      {hapticsSupported() && (
        <div className="rh-settings-toggle-row">
          <span className="rh-settings-toggle-copy">
            <span className="rh-settings-toggle-label">Haptics</span>
            <span className="rh-settings-section-note">
              Feel your tiles land, your scores and the end of each hand. Independent of Sound.
            </span>
          </span>
          <Button
            variant={hapticsOn ? 'tier-standard' : 'outline'}
            size="sm"
            role="switch"
            aria-checked={hapticsOn}
            aria-label="Haptics"
            className="rh-settings-toggle"
            onClick={() => setHapticsOn(!hapticsOn)}
          >
            {hapticsOn ? 'On' : 'Off'}
          </Button>
        </div>
      )}
    </SettingsSection>
  );
}

const LEGAL_ROWS: { mode: LegalMode; label: string; note: string }[] = [
  { mode: 'privacy', label: 'Privacy Policy', note: 'What we collect and how to delete it' },
  { mode: 'terms', label: 'Terms of Use', note: 'The rules for playing Racehorse' },
  { mode: 'support', label: 'Support', note: 'Account help, multiplayer and contact' },
];

function LegalSection({ onNavigate }: { onNavigate?: (mode: AppMode) => void }) {
  return (
    <SettingsSection eyebrow="Help" title="Legal and support" area="legal">
      <ul className="rh-settings-legal-list">
        {LEGAL_ROWS.map((row) => (
          <li key={row.mode}>
            <LegalLink mode={row.mode} onNavigate={onNavigate} className="rh-settings-legal-link">
              <span className="rh-settings-legal-copy">
                <span className="rh-settings-legal-label">{row.label}</span>
                <span className="rh-settings-legal-note">{row.note}</span>
              </span>
              <span className="rh-settings-legal-chevron" aria-hidden="true">›</span>
            </LegalLink>
          </li>
        ))}
      </ul>
    </SettingsSection>
  );
}

/**
 * Account and preferences, in one place.
 *
 * The route is prerendered (non-indexable) and directly linkable, so it has to
 * render coherently with no session — hence the signed-out branch rather than
 * a redirect, which would race the async session restore and bounce a
 * signed-in user on a slow connection.
 */
export function SettingsScreen({
  authUser,
  authProfile,
  onNavigate,
  onOpenAuth,
  onSignOut,
  onSaveUsername,
  onUpdatePassword,
  onUpdateEmail,
  onDeleteAccount,
}: SettingsScreenProps) {
  return (
    /*
     * Not HubViewportPage. That shell is deliberately viewport-contained —
     * "long content should scroll inside its panel" — which is right for a hub
     * of fixed panels and wrong for this, a stack of forms taller than any
     * viewport. On production it clipped everything below the fold with no way
     * to reach it. This is the how-to-play pattern instead: one scrollport
     * under a pinned nav.
     */
    <div className="rh-settings-page">
      <GlobalNav
        currentMode="settings"
        activeColor="var(--tier-standard)"
        solidDarkChrome
        onNavigate={onNavigate}
        onOpenAuth={onOpenAuth}
        onSignOut={onSignOut}
      />
      <main className="rh-settings-scroll">
      <div className="rh-settings">
        <header className="rh-settings-head">
          <p className="rh-settings-eyebrow">Account</p>
          <h1 className="rh-settings-title">Settings</h1>
        </header>

        {authUser ? (
          <>
            <UsernameSection
              currentUsername={authProfile?.username ?? ''}
              onSaveUsername={onSaveUsername}
            />
            <EmailSection currentEmail={authUser.email ?? null} onUpdateEmail={onUpdateEmail} />
            <PasswordSection onUpdatePassword={onUpdatePassword} />

            <PreferencesSection />

            <DangerZoneSection
              username={authProfile?.username ?? ''}
              guest={isGuestUser(authUser)}
              onDeleteAccount={onDeleteAccount}
            />
          </>
        ) : (
          <SettingsSection eyebrow="Account" title="Not signed in" area="signin">
            <p className="rh-settings-section-note">
              Sign in to manage your handle, your sign-in details, and your game preferences.
            </p>
            <Button variant="primary" onClick={() => onOpenAuth?.()}>
              Sign in
            </Button>
          </SettingsSection>
        )}

        {/* Sound and game speed are stored on the device, not the account, so they are
            offered whether or not anyone is signed in. */}
        {!authUser && <PreferencesSection />}

        <LegalSection onNavigate={onNavigate} />
      </div>
      </main>
    </div>
  );
}

export default SettingsScreen;
