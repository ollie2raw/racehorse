import { Suspense } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FriendInvitePopupBridge } from './multiplayer/FriendInvitePopupBridge';
import type { FriendInviteState } from './multiplayer/runtime/friendInviteRuntime';
import type { LegalMode } from './legal/legalModes';
import { retryableLazy } from './routes/retryableLazy';

const AuthModal = retryableLazy(() => import('./auth/AuthModal'));
const UsernameModal = retryableLazy(() => import('./auth/UsernameModal'));
const ChangePasswordModal = retryableLazy(() => import('./auth/ChangePasswordModal'));
const RecoveryConfirmModal = retryableLazy(() => import('./auth/RecoveryConfirmModal'));

export type AuthModalsLayerProps = {
  authModalOpen: boolean;
  supabaseEnabled: boolean;
  supabaseConfigError: string | null;
  onAuthModalClose: () => void;
  onSignIn: (
    email: string,
    password: string,
  ) => Promise<{ error: string | null; message?: string | null }>;
  onSignUp: (
    email: string,
    password: string,
    username?: string,
  ) => Promise<{ error: string | null; message?: string | null; pendingVerification?: boolean }>;
  onResetPassword: (email: string) => Promise<{ error: string | null; message?: string | null }>;
  onOpenLegal?: (mode: LegalMode) => void;
  /** The visitor is playing as a guest, so the sign-in dialog opens on "Create account". */
  isGuest?: boolean;
  passwordRecoveryPending: boolean;
  onUpdatePassword: (password: string) => Promise<{ error: string | null; message?: string | null }>;
  onPasswordRecoveryClose: () => void;
  usernameModalOpen: boolean;
  currentUsername: string | null;
  onUsernameSave: (username: string) => Promise<{ error: string | null }>;
  onUsernameClose: () => void;
  onUsernameSignOut: () => void | Promise<void>;
  signingOut: boolean;
};

export function AuthModalsLayer({
  authModalOpen,
  supabaseEnabled,
  supabaseConfigError,
  onAuthModalClose,
  onSignIn,
  onSignUp,
  onResetPassword,
  onOpenLegal,
  isGuest,
  passwordRecoveryPending,
  onUpdatePassword,
  onPasswordRecoveryClose,
  usernameModalOpen,
  currentUsername,
  onUsernameSave,
  onUsernameClose,
  onUsernameSignOut,
  signingOut,
}: AuthModalsLayerProps) {
  return (
    // The only React.lazy site with no ErrorBoundary above it: the route
    // boundaries live inside this layer's children, not around it. Without one
    // a failed modal chunk takes the whole tree down and, now that recovery
    // runs from the boundary, would have no way back.
    <ErrorBoundary context="auth-modals" fallback={null}>
    <Suspense fallback={null}>
      <AuthModal
        open={authModalOpen}
        supabaseEnabled={supabaseEnabled}
        supabaseConfigError={supabaseConfigError}
        onClose={onAuthModalClose}
        onSignIn={onSignIn}
        onSignUp={onSignUp}
        onResetPassword={onResetPassword}
        onOpenLegal={onOpenLegal}
        isGuest={isGuest}
      />
      <ChangePasswordModal
        open={passwordRecoveryPending}
        onUpdatePassword={onUpdatePassword}
        onClose={onPasswordRecoveryClose}
      />
      <RecoveryConfirmModal />
      <UsernameModal
        open={usernameModalOpen}
        currentUsername={currentUsername}
        onSave={onUsernameSave}
        onClose={onUsernameClose}
        onSignOut={onUsernameSignOut}
        signingOut={signingOut}
      />
    </Suspense>
    </ErrorBoundary>
  );
}

export function MultiplayerShellErrorFallback() {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100vh',
        background: 'var(--bg-obsidian)',
        color: 'rgba(255, 255, 255, 0.95)',
        fontFamily: 'var(--font-display, sans-serif)',
        gap: '16px',
      }}
    >
      <div style={{ fontSize: '32px' }}>⚠</div>
      <h2 style={{ fontSize: '20px', fontWeight: 700, margin: 0 }}>Match unavailable</h2>
      <p style={{ color: 'rgba(255, 255, 255, 0.35)', fontSize: '14px', margin: 0 }}>
        Something went wrong during your match.
      </p>
      <button
        onClick={() => { window.location.href = '/'; }}
        style={{
          background: 'var(--tier-elite)',
          color: 'var(--bg-obsidian)',
          border: 'none',
          borderRadius: '6px',
          padding: '10px 24px',
          fontSize: '14px',
          fontWeight: 700,
          cursor: 'pointer',
          marginTop: '8px',
        }}
      >
        Return to home
      </button>
    </div>
  );
}

export function FriendInvitePopupOverlay({
  invite,
  joining,
}: {
  invite: FriendInviteState | null;
  joining: boolean;
}) {
  if (!invite) return null;
  return <FriendInvitePopupBridge invite={invite} joining={joining} />;
}
