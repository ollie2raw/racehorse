'use no memo'; // handlers read the latest username and clear the status timer directly; keeps the lazy chunk small (same as useSharePreview)
import { useRef, useState } from 'react';
import { Button } from '../components/primitives';
import { copyText, shareOrCopy } from '../lib/shareOrCopy';
import { SITE_ORIGIN } from '../lib/siteUrl';
import './inviteFriendActions.css';

/** Copy-username and share-invite-link actions. Renders nothing without a username. */
export function InviteFriendActions({ username }: { username: string | null | undefined }) {
  const name = (username ?? '').trim().replace(/^@/, '');
  const [note, setNote] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  if (!name) return null;
  const report = (outcome: string) => {
    if (outcome === 'dismissed') return;
    setNote(outcome === 'failed' ? `Couldn’t copy. My username is ${name}` : outcome === 'shared' ? 'Shared' : 'Copied');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNote(''), 3000);
  };
  return (
    <div className="rh-invite-actions">
      <div className="rh-invite-actions__row">
        <Button variant="outline" onClick={async () => report((await copyText(name)) ? 'copied' : 'failed')}>Copy my username</Button>
        <Button variant="secondary" onClick={async () => report(await shareOrCopy({ text: `Add me on Racehorse (${name}): ${SITE_ORIGIN}/players/${encodeURIComponent(name)}` }))}>Share invite link</Button>
      </div>
      <p className="rh-invite-actions__status" role="status">{note}</p>
    </div>
  );
}
