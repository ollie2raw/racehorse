import { useCallback, useEffect, useState } from 'react';
import { rememberReturnPath, safeReturnPath } from '../auth/returnPath';
import type { User } from '@supabase/supabase-js';
import { sendFriendRequest } from '../friends/friendsApi';
import { InviteFriendActions } from '../friends/InviteFriendActions';
import { usePlayerIdentityModel } from '../identity/usePlayerIdentityModel';
import { PlayerCompetitiveSummary } from '../identity/components/PlayerCompetitiveSummary';
import { PlayerIdentityHeader } from '../identity/components/PlayerIdentityHeader';
import { PlayerIdentityHighlights } from '../identity/components/PlayerIdentityHighlights';
import { PlayerMilestoneShelf } from '../identity/components/PlayerMilestoneShelf';
import { selectNonDuplicateMilestones } from '../identity/components/PlayerMilestoneShelf';
import { PlayerModeSummary } from '../identity/components/PlayerModeSummary';
import { PlayerRecentForm } from '../identity/components/PlayerRecentForm';
import { PlayerRelationshipCard } from '../identity/components/PlayerRelationshipCard';
import { PlayerSafetyActions } from '../moderation/PlayerSafetyActions';
import './publicProfile.css';
import { Button } from '../components/primitives/Button';

interface PublicProfileScreenProps {
  username: string;
  user: User | null;
  onClose: () => void;
  showToast: (msg: string) => void;
  onChallenge?: (username: string) => void;
  onSpectate?: (roomCode: string) => void;
  onOpenAuth?: () => void;
  /** Opens Play vs Fritz setup: the call to action on your own profile before your first rated game. */
  onPlay?: () => void;
}

export default function PublicProfileScreen({ username, user, onClose, showToast, onChallenge, onSpectate, onOpenAuth, onPlay }: PublicProfileScreenProps) {
  const identityState = usePlayerIdentityModel({ subjectUserId: null, subjectUsername: username, currentUserId: user?.id ?? null });
  const model = identityState.model;
  const [addingFriend, setAddingFriend] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const handleBlockedChange = useCallback((next: boolean) => setBlocked(next), []);

  const handleAddFriend = async () => {
    if (!user || !model?.subject.username) return;
    setAddingFriend(true);
    const result = await sendFriendRequest(user.id, model.subject.username);
    setAddingFriend(false);
    if (result.error) { showToast(result.error); return; }
    showToast(`Friend request sent to ${model.subject.username}`);
  };

  // A signed-out visitor on an invite link: remember where to come back to after sign-in or sign-up.
  const guestReturnPath = !user ? safeReturnPath(`/players/${username}`) : null;
  const showingGuestGate = Boolean(guestReturnPath) && !identityState.loading && (!model || model.sourceStatus.public_profile === 'error' || model.sourceStatus.public_profile === 'unavailable');
  useEffect(() => {
    if (showingGuestGate) rememberReturnPath(guestReturnPath);
  }, [showingGuestGate, guestReturnPath]);

  if (identityState.loading) {
    return <div className="rh-pp-screen" aria-busy="true"><div className="rh-pp-loading"><div className="identity-loading-skeleton" aria-label="Loading player profile"><span className="identity-loading-skeleton__avatar" /><span className="identity-loading-skeleton__line identity-loading-skeleton__line--name" /><span className="identity-loading-skeleton__line" /><span className="identity-loading-skeleton__panel" /></div></div></div>;
  }

  if (!model || model.sourceStatus.public_profile === 'error' || model.sourceStatus.public_profile === 'unavailable') {
    // Profiles are auth-gated by design, so a signed-out visitor following a
    // shared link always lands here — that is a sign-in gate, not an error, and
    // it needs a way forward (P1-4).
    const isGuestGate = !user;
    return (
      <div className="rh-pp-screen">
        <div className="rh-pp-header">
          <button type="button" className="rh-pp-back" data-rh-parent-back onClick={onClose} aria-label="Back"><span aria-hidden="true">←</span></button>
          <span className="rh-pp-breadcrumb">Player Profile</span>
        </div>
        <div className="rh-pp-error-state" role="alert">
          <p className="rh-pp-error-state__message">
            {isGuestGate
              ? (guestReturnPath ? `Sign in to see ${username}’s profile. You will come back here.` : 'Sign in to view player profiles.')
              : (identityState.error ?? `We couldn’t find a player called “${username}”.`)}
          </p>
          <div className="rh-pp-error-state__actions">
            {isGuestGate && onOpenAuth ? (
              <button type="button" className="rh-pp-error-state__cta" onClick={onOpenAuth}>Sign in</button>
            ) : null}
            <button type="button" className="rh-pp-error-state__link" onClick={onClose}>Back to home</button>
          </div>
        </div>
      </div>
    );
  }

  const featuredRelationship = model.identitySignals.featured.some((signal) => signal.domain === 'rivalry');
  const c = model.competitive;
  const noRatedGames = c.rankedGames === 0 && c.recentMatches.length === 0
    && (!model.subject.isCurrentUser || model.sourceStatus.personal_insights === 'ready');
  const remainingMilestones = selectNonDuplicateMilestones(model.identitySignals.featured, model.milestones)
    // Shown in the headline numbers above.
    .filter(({ type }) => noRatedGames || !['rating_peak', 'ranked_games', 'best_streak'].includes(type));

  return (
    <div className="rh-pp-screen">
      <div className="rh-pp-header">
        <button type="button" className="rh-pp-back" data-rh-parent-back onClick={onClose} aria-label="Back"><span aria-hidden="true">←</span></button>
        <span className="rh-pp-breadcrumb">Player Profile</span>
      </div>
      {/* The rh-pp-col / rh-pp-detail wrappers are layout-neutral on the web
          (display: contents) and form the two-column native landscape page. */}
      <main className="rh-pp-content">
        <div className="rh-pp-col rh-pp-col--identity">
          <PlayerIdentityHeader
            subject={model.subject}
            competitive={model.competitive}
            canInteract={Boolean(user) && !blocked}
            addingFriend={addingFriend}
            onAddFriend={handleAddFriend}
            onChallenge={onChallenge}
            onSpectate={onSpectate}
          />
          {user && model.subject.isCurrentUser ? <InviteFriendActions username={model.subject.username} /> : null}
          {user && !model.subject.isCurrentUser && model.subject.userId && model.subject.username ? (
            <PlayerSafetyActions
              subjectUserId={model.subject.userId}
              subjectUsername={model.subject.username}
              onToast={showToast}
              onBlockedChange={handleBlockedChange}
            />
          ) : null}
          <PlayerIdentityHighlights signals={model.identitySignals.featured} isCurrentUser={model.subject.isCurrentUser} />
        </div>
        <div className="rh-pp-col rh-pp-col--stats">
          {noRatedGames ? (
            <div className="rh-pp-empty">
              <p>{model.subject.isCurrentUser ? 'No rated games yet.' : `${model.subject.username ?? username} has no rated games yet.`}</p>
              {model.subject.isCurrentUser && onPlay && <Button variant="tier-elite" onClick={onPlay}>Play vs Fritz</Button>}
            </div>
          ) : <PlayerCompetitiveSummary competitive={model.competitive} />}
          <div className="rh-pp-detail">
            <div className="rh-pp-detail__stack">
              <PlayerModeSummary model={model} />
              <PlayerMilestoneShelf milestones={remainingMilestones} />
            </div>
            <PlayerRecentForm competitive={model.competitive} />
          </div>
        </div>
        <PlayerRelationshipCard subject={model.subject} rivalry={model.rivalry} featuredRelationship={featuredRelationship} />
      </main>
    </div>
  );
}
