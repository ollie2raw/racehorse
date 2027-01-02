import { useEffect, useState } from 'react';
import { FRIEND_CHALLENGE_MATCH_SUMMARY, type FriendInvitePayload } from './friendChallenge';
import './friendChallenge.css';
import { AvatarArt } from '../avatars/AvatarArt';

interface IncomingFriendChallengeCardProps {
  invite: FriendInvitePayload;
  joining: boolean;
  onAccept: () => void;
  onDecline: () => void;
}

/** Whole seconds left before `expiresAt`, or null when the invite carries no deadline. */
export function secondsUntilExpiry(expiresAt: number | undefined, now: number): number | null {
  if (typeof expiresAt !== 'number') return null;
  return Math.max(0, Math.ceil((expiresAt - now) / 1000));
}

export default function IncomingFriendChallengeCard({
  invite,
  joining,
  onAccept,
  onDecline,
}: IncomingFriendChallengeCardProps) {
  // Always the app's own text, never what arrived on the wire.
  const summary = FRIEND_CHALLENGE_MATCH_SUMMARY;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (typeof invite.expiresAt !== 'number') return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [invite.expiresAt]);
  const secondsLeft = secondsUntilExpiry(invite.expiresAt, now);
  const expired = secondsLeft === 0;
  const initials = invite.fromUsername.slice(0, 2).toUpperCase();

  return (
    <div className="rh-friend-challenge-card" role="dialog" aria-label="Incoming challenge">
      <div className="rh-friend-challenge-card__avatar" aria-hidden>
        <AvatarArt userId={invite.fromUserId}>{initials}</AvatarArt>
      </div>
      <div className="rh-friend-challenge-card__copy">
        <p className="rh-friend-challenge-card__title">
          <strong>@{invite.fromUsername}</strong> challenged you to a private match.
        </p>
        <p className="rh-friend-challenge-card__meta">{summary}</p>
        {secondsLeft !== null ? (
          <p
            className={`rh-friend-challenge-card__expiry${expired ? ' rh-friend-challenge-card__expiry--expired' : ''}`}
            role={expired ? 'status' : undefined}
          >
            {expired ? 'Expired. Ask them to send a new challenge.' : `Expires in ${secondsLeft}s`}
          </p>
        ) : null}
      </div>
      <div className="rh-friend-challenge-card__actions">
        <button
          type="button"
          className="rh-friend-challenge-card__btn rh-friend-challenge-card__btn--accept"
          onClick={onAccept}
          disabled={joining || expired}
        >
          {joining ? 'Joining…' : 'Accept'}
        </button>
        <button
          type="button"
          className="rh-friend-challenge-card__btn rh-friend-challenge-card__btn--decline"
          onClick={onDecline}
          disabled={joining}
        >
          Decline
        </button>
      </div>
    </div>
  );
}
