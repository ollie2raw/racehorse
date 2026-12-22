'use no memo';
import { useState } from 'react';
import { Button } from '../components/primitives';
import { copyText, shareOrCopy } from '../lib/shareOrCopy';
import { SITE_ORIGIN } from '../lib/siteUrl';
import './inviteFriendActions.css';

/** Copy-username and share-invite-link actions. Renders nothing without a username. */
export function InviteFriendActions({ username }: { username: string | null | undefined }) {
  const name = (username ?? '').trim().replace(/^@/, '');
  const [note, setNote] = useState('');
  if (!name) return null;
  const report = (outcome: string) => {
    if (outcome !== 'dismissed') setNote(outcome === 'failed' ? `Couldn’t copy. My username is ${name}` : outcome === 'shared' ? 'Shared' : 'Copied');
  };
  return (
    <div className="rh-invite-actions">
      <div className="rh-invite-actions__row">
        <Button variant="outline" size="sm" onClick={async () => report((await copyText(name)) ? 'copied' : 'failed')}>Copy my username</Button>
        <Button variant="secondary" size="sm" onClick={async () => report(await shareOrCopy({ text: `Add me on Racehorse: ${SITE_ORIGIN}/players/${encodeURIComponent(name)}` }))}>Share invite link</Button>
      </div>
      <p className="rh-invite-actions__status" role="status">{note}</p>
    </div>
  );
}
