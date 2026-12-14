import { beforeEach, describe, expect, it } from 'vitest';
import {
  FIRST_GAME_HINTS_KEY,
  loadSeenHints,
  markHintSeen,
  resolveHint,
  type FirstGameHintInput,
} from './firstGameHints';

function base(over: Partial<FirstGameHintInput> = {}): FirstGameHintInput {
  return {
    pending: true,
    playVsFritz: true,
    isGuided: false,
    isGuidedV2: false,
    isAuthoring: false,
    isAuthoringV2: false,
    isDailyFritz: false,
    isJourneyTrial: false,
    isGhost: false,
    viewingHistory: false,
    preGame: { phase: null, isPlayerPickEnabled: false },
    handNumber: 1,
    currentPlayer: 'bot',
    handOver: false,
    gameOver: false,
    hasBoard: true,
    handRevealActive: false,
    playableCount: 3,
    boneyardCount: 9,
    scoreToast: null,
    openEndsSum: 0,
    youScore: 0,
    botScore: 0,
    winningScore: 60,
    seen: [],
    ...over,
  };
}

const opening = { preGame: { phase: 'pick-player', isPlayerPickEnabled: true } };
const scored = (points = 3, sum = 15) => ({
  scoreToast: { kind: 'score' as const, tone: 'you' as const, visible: true, points },
  openEndsSum: sum,
});
const stuck = { currentPlayer: 'you' as const, playableCount: 0 };
const behind = { handNumber: 2, youScore: 5, botScore: 40 };

describe('resolveHint triggers', () => {
  it('opening', () => {
    expect(resolveHint(base(opening))).toEqual({ id: 'opening', text: 'Each side picks a tile: the bigger one plays first.' });
    expect(resolveHint(base({ preGame: { phase: 'pick-player', isPlayerPickEnabled: false } }))).toBeNull();
  });
  it('first_score uses the open-ends sum when it matches the points', () => {
    expect(resolveHint(base(scored(3, 15)))?.text).toBe("Your open ends added up to 15 — that's 3 points.");
    expect(resolveHint(base(scored(1, 5)))?.text).toBe("Your open ends added up to 5 — that's 1 point.");
  });
  it('first_score falls back to the toast points when the ends moved on', () => {
    expect(resolveHint(base(scored(3, 7)))?.text).toBe('Open ends that add up to a multiple of 5 score — you got 3 points.');
  });
  it('first_score ignores the bot, notices and zero points', () => {
    const t = scored().scoreToast;
    expect(resolveHint(base({ scoreToast: { ...t, tone: 'bot' } }))).toBeNull();
    expect(resolveHint(base({ scoreToast: { ...t, kind: 'notice' } }))).toBeNull();
    expect(resolveHint(base({ scoreToast: { ...t, points: 0 } }))).toBeNull();
    expect(resolveHint(base({ scoreToast: { ...t, visible: false } }))).toBeNull();
  });
  it('no_playable: draw vs pass wording follows the drawable boneyard', () => {
    expect(resolveHint(base({ ...stuck, boneyardCount: 5 }))?.text).toBe('No playable tile, so you draw from the boneyard until one fits.');
    expect(resolveHint(base({ ...stuck, boneyardCount: 2 }))?.text).toBe('No playable tile and nothing left to draw, so your turn passes.');
    expect(resolveHint(base({ ...stuck, boneyardCount: 0 }))?.id).toBe('no_playable');
    expect(resolveHint(base({ ...stuck, currentPlayer: 'bot' }))).toBeNull();
    expect(resolveHint(base({ ...stuck, hasBoard: false }))).toBeNull();
    expect(resolveHint(base({ ...stuck, handOver: true }))).toBeNull();
  });
  it('first_hand_end only when well behind on hand 2', () => {
    expect(resolveHint(base(behind))?.text).toBe("Hands add up. First to 60 wins — you're 35 behind with plenty of hands left.");
    expect(resolveHint(base({ ...behind, youScore: 30, botScore: 40 }))).toBeNull(); // gap 10 <= 20
    expect(resolveHint(base({ ...behind, youScore: 40, botScore: 5 }))).toBeNull(); // ahead
    expect(resolveHint(base({ ...behind, youScore: 0, botScore: 50 }))).toBeNull(); // bot nearly done
    expect(resolveHint(base({ ...behind, handNumber: 1 }))).toBeNull();
    expect(resolveHint(base({ ...behind, handRevealActive: true }))).toBeNull();
  });
});

describe('resolveHint gating', () => {
  const all = { ...opening, ...scored(), ...stuck };
  it('never in non-regular modes', () => {
    for (const off of [
      { playVsFritz: false }, { isGuided: true }, { isGuidedV2: true }, { isAuthoring: true },
      { isAuthoringV2: true }, { isDailyFritz: true }, { isJourneyTrial: true }, { isGhost: true },
      { viewingHistory: true },
    ]) {
      expect(resolveHint(base({ ...all, ...off }))).toBeNull();
    }
  });
  it('nothing once the first regular game is no longer pending', () => {
    expect(resolveHint(base({ ...all, pending: false }))).toBeNull();
  });
  it('each hint at most once', () => {
    expect(resolveHint(base({ ...opening, seen: ['opening'] }))).toBeNull();
    expect(resolveHint(base({ ...scored(), seen: ['first_score'] }))).toBeNull();
    expect(resolveHint(base({ ...stuck, seen: ['no_playable'] }))).toBeNull();
    expect(resolveHint(base({ ...behind, seen: ['first_hand_end'] }))).toBeNull();
  });
  it('priority when triggers coincide: hand_end > score > no_playable > opening', () => {
    expect(resolveHint(base({ ...all, ...behind }))?.id).toBe('first_hand_end');
    expect(resolveHint(base({ ...all, seen: ['first_hand_end'] }))?.id).toBe('first_score');
    expect(resolveHint(base({ ...all, seen: ['first_score'] }))?.id).toBe('no_playable');
    expect(resolveHint(base({ ...all, seen: ['first_score', 'no_playable'] }))?.id).toBe('opening');
  });
  it('shows at most four across a game', () => {
    const shown: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      const hint = resolveHint(base({ ...all, ...behind, seen: shown }));
      if (!hint) break;
      shown.push(hint.id);
    }
    expect(shown.sort()).toEqual(['first_hand_end', 'first_score', 'no_playable', 'opening']);
    expect(resolveHint(base({ ...all, ...behind, seen: [...shown, 'extra'] }))).toBeNull();
  });
});

describe('seen persistence', () => {
  beforeEach(() => window.localStorage.clear());
  it('round-trips', () => {
    expect(loadSeenHints()).toEqual([]);
    expect(markHintSeen('opening')).toEqual(['opening']);
    expect(markHintSeen('opening')).toEqual(['opening']);
    expect(markHintSeen('first_score')).toEqual(['opening', 'first_score']);
    expect(JSON.parse(window.localStorage.getItem(FIRST_GAME_HINTS_KEY)!)).toEqual({ seen: ['opening', 'first_score'] });
  });
  it('tolerates corrupt data', () => {
    window.localStorage.setItem(FIRST_GAME_HINTS_KEY, '{nope');
    expect(loadSeenHints()).toBeNull();
    window.localStorage.setItem(FIRST_GAME_HINTS_KEY, '{"seen":"x"}');
    expect(loadSeenHints()).toEqual([]);
  });
  it('blocked storage reads as null (show nothing) and refuses writes', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage')!;
    Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new Error('blocked'); } });
    try {
      expect(loadSeenHints()).toBeNull();
      expect(markHintSeen('opening')).toBeNull();
    } finally {
      Object.defineProperty(window, 'localStorage', original);
    }
  });
  it('a refused write reads as null so the hint is never repeated', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage')!;
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: { getItem: () => null, setItem: () => { throw new Error('full'); } },
    });
    try {
      expect(markHintSeen('opening')).toBeNull();
    } finally {
      Object.defineProperty(window, 'localStorage', original);
    }
  });
});
