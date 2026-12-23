/**
 * What the in-game "Leave" confirmation says for each way of playing a bot match. Every line states what the leave action
 * really does for that mode (see the table in the PR that introduced this file); change the behaviour and this copy together.
 */
export type BotLeaveKind =
  /** A signed-in (or guest-account) Play vs Fritz match: the server marks the match abandoned, no rating write. */
  | 'standalone'
  /** Daily Fritz: nothing is abandoned; the set stays in progress and resumes from the hub. */
  | 'daily-fritz'
  /** Guided Match: no progress is stored, the next start begins again. */
  | 'guided'
  /** A Journey stage match: the attempt is settled as abandoned, the stage is not completed. */
  | 'journey'
  /** Ghost match, unrated practice, or a game played with no session: nothing is recorded. */
  | 'unrecorded'
  /** Admin authoring tools: keeps the generic modal copy. */
  | 'authoring';

export function deriveBotLeaveKind(flags: {
  isJourneyTrial: boolean;
  isDailyFritzMode: boolean;
  isGuidedMode: boolean;
  isGuidedV2Mode: boolean;
  isAuthoringMode: boolean;
  isAuthoringV2Mode: boolean;
  isStandaloneFritzMatch: boolean;
}): BotLeaveKind {
  if (flags.isJourneyTrial) return 'journey';
  if (flags.isDailyFritzMode) return 'daily-fritz';
  if (flags.isAuthoringMode || flags.isAuthoringV2Mode) return 'authoring';
  if (flags.isGuidedMode || flags.isGuidedV2Mode) return 'guided';
  if (flags.isStandaloneFritzMatch) return 'standalone';
  return 'unrecorded';
}

/** The modal body for a kind, or undefined to keep the modal's own default (authoring only). */
export function botLeaveCopy(kind: BotLeaveKind): string | undefined {
  switch (kind) {
    case 'standalone':
      return "This match can't be resumed. It will be marked as abandoned, and your rating won't change.";
    case 'daily-fritz':
      return "Your set stays in progress. Games you've finished are saved, and you can resume today's set from Daily Fritz until tomorrow's set opens.";
    case 'guided':
      return "Leaving ends this guided match. It isn't saved, so you'll start again from the beginning next time.";
    case 'journey':
      return "This attempt will be marked as abandoned and won't count toward finishing the stage. You can start a new attempt from the Journey.";
    case 'unrecorded':
      return "Leaving ends this game. It can't be resumed and won't count as a result.";
    case 'authoring':
      return undefined;
  }
}
