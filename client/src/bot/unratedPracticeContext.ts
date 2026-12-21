import { createContext, useContext } from 'react';

/**
 * True inside the unrated Fritz practice game started from Quick Match. Read by the few places that would otherwise record a finished Play vs Fritz
 * game (today the device-local "first regular game" onboarding flag), so the practice game counts nowhere without threading a prop through the
 * match view-model. Provided by the bot match route.
 */
export const UnratedPracticeContext = createContext(false);

export function useIsUnratedPractice(): boolean {
  return useContext(UnratedPracticeContext);
}
