import { useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { isAnonymousUser } from '../auth/guestSession';
import { getInitials } from '../components/hub/playerInitialsAvatarUtils';
import { Button } from '../components/primitives';
import { IDLE, useSettingsAction } from '../screens/settingsAction';
import { SettingsSection, StatusLine } from '../screens/SettingsSection';
import { AVATARS } from './avatarRegistry';
import { useAvatarChoice } from './avatarStore';
import { saveAvatar } from './saveAvatar';
import './avatarPicker.css';

/** Pick, then save: arrowing through the radio group must not write once per key press. */
export default function CharacterSection({ user, username = '' }: { user: User; username?: string }) {
  const guest = isAnonymousUser(user);
  const { avatarId, unavailable } = useAvatarChoice(guest ? null : user.id);
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const { pending, status, setStatus, run } = useSettingsAction();
  // An id this build does not have draws initials everywhere, so the picker says initials too.
  const saved = avatarId === undefined ? undefined : (AVATARS.find((avatar) => avatar.id === avatarId)?.id ?? null);
  const selected = picked === undefined ? saved : picked;

  if (unavailable) return null;

  const choices = [{ id: null, label: 'Initials', src: null }, ...AVATARS];

  return (
    <SettingsSection eyebrow="Identity" title="Character" area="character">
      {guest ? (
        <p className="rh-settings-section-note">Create a free account to pick a character.</p>
      ) : (
        <>
          <p className="rh-settings-section-note">Shown in place of your initials to signed-in players.</p>
          <fieldset className="rh-avatar-picker" disabled={pending}>
            <legend className="rh-avatar-picker-legend">Character</legend>
            {choices.map((choice) => (
              <label key={choice.id ?? 'initials'} className="rh-avatar-choice">
                <input
                  type="radio"
                  name="rh-avatar"
                  className="rh-avatar-choice-input"
                  checked={selected === choice.id}
                  onChange={() => {
                    setPicked(choice.id);
                    setStatus(IDLE);
                  }}
                />
                <span className="rh-avatar-choice-face" aria-hidden="true">
                  {choice.src ? (
                    <img src={choice.src} alt="" width={128} height={128} loading="lazy" decoding="async" />
                  ) : (
                    getInitials(username || 'Player')
                  )}
                </span>
                <span className="rh-avatar-choice-name">{choice.label}</span>
              </label>
            ))}
          </fieldset>
          <StatusLine status={status} />
          <Button
            variant="primary"
            aria-label={pending ? undefined : 'Save character'}
            disabled={pending || selected === undefined}
            onClick={() => void run(() => saveAvatar(user.id, selected ?? null))}
          >
            {pending ? 'Saving…' : 'Save'}
          </Button>
        </>
      )}
    </SettingsSection>
  );
}
