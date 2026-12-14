/**
 * First-game contextual hints: a pure resolver plus the tiny seen-flag store.
 *
 * Not a tutorial. At most four one-line hints, each shown at most once ever on this device, and only while the
 * player's first REGULAR Play vs Fritz game is still pending. Every sentence is checked against the real rules:
 *  - opening: the pre-game draw winner starts hand 1 (preGameDrawLogic.ts resolveWinner / botEngine.resolveHandStarter);
 *    higher total pips wins, ties broken by the higher single pip (game-core pregameDraw.ts comparePregameDrawTiles).
 *  - first_score: points = openEndsSum / 5 when the sum is a multiple of 5, else 0 (game-core scoring.ts computePlayScore).
 *  - no_playable: with no legal play the app draws for you until a tile fits, then passes automatically when only the
 *    two locked boneyard tiles remain (usePlayerNoMoveEffect.ts, botEngine.ts BONEYARD_LOCKED_COUNT = 2).
 */
export const FIRST_GAME_HINTS_KEY = 'rh_first_game_hints_v1';

export type FirstGameHintId = 'opening' | 'first_score' | 'no_playable' | 'first_hand_end';

export const FIRST_GAME_HINT_IDS: readonly FirstGameHintId[] = [
  'first_hand_end',
  'first_score',
  'no_playable',
  'opening',
];

export const MAX_FIRST_GAME_HINTS = 4;

/** Tiles at the bottom of the boneyard that can never be drawn (botEngine.ts BONEYARD_LOCKED_COUNT). */
export const BONEYARD_LOCKED_COUNT = 2;

export type FirstGameHintInput = {
  /** isFirstRegularGamePending(). */
  pending: boolean;
  /** A plain Play vs Fritz match, guests included (layout.isPlayVsFritzGameOver; isStandaloneFritzMatch needs a signed-in user). */
  playVsFritz: boolean;
  isGuided: boolean;
  isGuidedV2: boolean;
  isAuthoring: boolean;
  isAuthoringV2: boolean;
  isDailyFritz: boolean;
  isJourneyTrial: boolean;
  isGhost: boolean;
  viewingHistory: boolean;
  preGame: { phase: string | null; isPlayerPickEnabled: boolean };
  handNumber: number;
  currentPlayer: 'you' | 'bot';
  handOver: boolean;
  gameOver: boolean;
  hasBoard: boolean;
  handRevealActive: boolean;
  playableCount: number;
  boneyardCount: number;
  scoreToast: { kind: 'score' | 'notice'; tone: 'you' | 'bot'; visible: boolean; points?: number } | null;
  openEndsSum: number;
  youScore: number;
  botScore: number;
  winningScore: number;
  /** Ids already shown on this device. */
  seen: readonly string[];
};

export type ResolvedHint = { id: FirstGameHintId; text: string };

function isEligibleMode(input: FirstGameHintInput): boolean {
  return (
    input.playVsFritz
    && !input.isGuided
    && !input.isGuidedV2
    && !input.isAuthoring
    && !input.isAuthoringV2
    && !input.isDailyFritz
    && !input.isJourneyTrial
    && !input.isGhost
    && !input.viewingHistory
  );
}

export function buildFirstScoreText(points: number, openEndsSum: number): string {
  const unit = points === 1 ? 'point' : 'points';
  if (openEndsSum > 0 && openEndsSum % 5 === 0 && openEndsSum / 5 === points) {
    return `Your open ends added up to ${openEndsSum} — that's ${points} ${unit}.`;
  }
  return `Open ends that add up to a multiple of 5 score — you got ${points} ${unit}.`;
}

export function buildNoPlayableText(boneyardCount: number): string {
  return boneyardCount > BONEYARD_LOCKED_COUNT
    ? 'No playable tile, so you draw from the boneyard until one fits.'
    : 'No playable tile and nothing left to draw, so your turn passes.';
}

export function buildHandEndText(winningScore: number, gap: number): string {
  return `Hands add up. First to ${winningScore} wins — you're ${gap} behind with plenty of hands left.`;
}

/**
 * Which hint (if any) should show right now. Priority when triggers coincide:
 * first_hand_end > first_score > no_playable > opening.
 */
export function resolveHint(input: FirstGameHintInput): ResolvedHint | null {
  if (!input.pending || !isEligibleMode(input)) return null;
  if (input.seen.length >= MAX_FIRST_GAME_HINTS) return null;
  const unseen = (id: FirstGameHintId) => !input.seen.includes(id);

  // The first hand is over (hand 2 is dealt, the hand-over card has gone) and the player is well behind.
  // Shown on hand 2 rather than during the hand-over card, which would cover it.
  if (unseen('first_hand_end') && input.handNumber === 2 && !input.handOver && !input.gameOver && !input.handRevealActive) {
    const gap = input.botScore - input.youScore;
    if (gap > input.winningScore / 3 && input.botScore < input.winningScore * 0.75) {
      return { id: 'first_hand_end', text: buildHandEndText(input.winningScore, gap) };
    }
  }

  const toast = input.scoreToast;
  if (
    unseen('first_score')
    && toast && toast.visible && toast.kind === 'score' && toast.tone === 'you'
    && typeof toast.points === 'number' && toast.points > 0
  ) {
    return { id: 'first_score', text: buildFirstScoreText(toast.points, input.openEndsSum) };
  }

  if (
    unseen('no_playable')
    && input.hasBoard && input.handNumber >= 1
    && input.currentPlayer === 'you' && !input.handOver && !input.gameOver && !input.handRevealActive
    && input.playableCount === 0
  ) {
    return { id: 'no_playable', text: buildNoPlayableText(input.boneyardCount) };
  }

  if (unseen('opening') && input.preGame.phase === 'pick-player' && input.preGame.isPlayerPickEnabled) {
    return { id: 'opening', text: 'Each side picks a tile: the bigger one plays first.' };
  }

  return null;
}

/** Seen ids, or null when storage is blocked (then no hint may show). */
export function loadSeenHints(): string[] | null {
  try {
    const raw = window.localStorage.getItem(FIRST_GAME_HINTS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    const seen = (parsed as { seen?: unknown } | null)?.seen;
    if (!Array.isArray(seen)) return [];
    return seen.filter((v): v is string => typeof v === 'string');
  } catch {
    return null;
  }
}

/** Persist a seen id. Returns the new list, or null when storage refused the write. */
export function markHintSeen(id: string): string[] | null {
  const current = loadSeenHints();
  if (current == null) return null;
  const next = current.includes(id) ? current : [...current, id];
  try {
    window.localStorage.setItem(FIRST_GAME_HINTS_KEY, JSON.stringify({ seen: next }));
    return next;
  } catch {
    return null;
  }
}
