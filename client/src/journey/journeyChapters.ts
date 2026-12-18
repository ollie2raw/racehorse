import { CH1_FRITZ_TRAIL_NODES } from './chapters/ch1FritzTrail.nodes.ts';
import {
  JOURNEY_CHAPTER_2_ID,
  JOURNEY_CHAPTER_3_ID,
  JOURNEY_CHAPTER_4_ID,
  JOURNEY_CHAPTER_5_ID,
  JOURNEY_CHAPTER_6_ID,
} from './journeyChapterIds.ts';
import {
  JOURNEY_CHAPTER_1_ID,
  type JourneyChapterDefinition,
  type JourneyChapterProgress,
  type JourneyChapterReleaseStatus,
  type JourneyChapterRuntimeStatus,
  type JourneyNode,
  type JourneyProgress,
} from './journeyTypes.ts';

export {
  JOURNEY_CHAPTER_2_ID,
  JOURNEY_CHAPTER_3_ID,
  JOURNEY_CHAPTER_4_ID,
  JOURNEY_CHAPTER_5_ID,
  JOURNEY_CHAPTER_6_ID,
} from './journeyChapterIds.ts';

/**
 * Version of Chapter One's node layout, stamped on its stored progress (`layoutVersion`).
 *
 *   1  The original ten-node Fritz Trail. Never stamped: its progress has no `layoutVersion`.
 *   2  The nine-stage Chapter One (Read the Gate ... Handicap Stakes).
 *
 * Several node IDs were reused for different stages in version 2 (e.g. `ch1-n02` was "First Score",
 * now "Dot's Table"; `ch1-n10` was a Master boss, now Handicap Stakes), so a completion recorded under
 * version 1 cannot be interpreted under version 2. Bump this - and add a step to `journeyStorage` - the
 * next time Chapter One's stages are reshaped in a way that reuses an ID for something different.
 */
export const JOURNEY_CHAPTER_ONE_LAYOUT_VERSION = 2;

/**
 * Chapters 2-6 are held back (JOURNEY_CHAPTER_ONE_SLICE) and their node data is large, so it is not in the entry bundle: it is
 * loaded on demand (`loadJourneyLaterChapters`) and registered into the definitions below, which start with `nodes: []`. What
 * the always-loaded code needs from those chapters is only their size and ids, so that is all that lives here. Node ids for
 * chapters 2-6 are `chN-nXX`, 01 to the count, in order; journeyLaterChapters.test.ts pins both to the real data, so this
 * cannot drift from it.
 */
export const JOURNEY_LATER_CHAPTER_NODE_COUNTS = {
  [JOURNEY_CHAPTER_2_ID]: 12,
  [JOURNEY_CHAPTER_3_ID]: 20,
  [JOURNEY_CHAPTER_4_ID]: 24,
  [JOURNEY_CHAPTER_5_ID]: 24,
  [JOURNEY_CHAPTER_6_ID]: 16,
} as const;

const laterChapterNodeIds = (chapterId: keyof typeof JOURNEY_LATER_CHAPTER_NODE_COUNTS): string[] => {
  const prefix = chapterId.slice(0, 3); // 'ch2'
  return Array.from({ length: JOURNEY_LATER_CHAPTER_NODE_COUNTS[chapterId] }, (_, i) => `${prefix}-n${String(i + 1).padStart(2, '0')}`);
};

export const JOURNEY_CHAPTER_DEFINITIONS: JourneyChapterDefinition[] = [
  {
    chapterId: JOURNEY_CHAPTER_1_ID,
    chapterNumber: 1,
    title: 'The Fritz Trail',
    subtitle: 'Chapter 1 · Proving Ground',
    description:
      'Nine stages from your first lesson at the gate to the Handicap Stakes—the opening march of a much longer Journey.',
    totalNodes: CH1_FRITZ_TRAIL_NODES.length,
    finalReward: 'Fritz Trail Conqueror',
    // Shown on the home card while the trail is in progress and again in the completion dialog, so it must be true at both moments: no next chapter is
    // revealed by clearing this one yet (Chapters 2-6 are held back, see JOURNEY_CHAPTER_ONE_SLICE), so it does not promise one.
    nextChapterCopy: 'More chapters of Racehorse Journey are on the way.',
    releaseStatus: 'playable',
    nodes: CH1_FRITZ_TRAIL_NODES,
  },
  {
    chapterId: JOURNEY_CHAPTER_2_ID,
    chapterNumber: 2,
    title: 'The High Line',
    subtitle: 'Chapter 2 · Tactical Ground',
    description:
      'Sharper reads, tighter boards, and Fritz lines that punish every free end you leave open.',
    totalNodes: JOURNEY_LATER_CHAPTER_NODE_COUNTS[JOURNEY_CHAPTER_2_ID],
    finalReward: 'High Line Crest',
    nextChapterCopy: 'Clear The High Line to reveal what marches next.',
    releaseStatus: 'playable',
    unlockRequiresChapterId: JOURNEY_CHAPTER_1_ID,
    nodes: [], // filled in place by registerJourneyChapterNodes (journeyLaterChapters.ts)
  },
  {
    chapterId: JOURNEY_CHAPTER_3_ID,
    chapterNumber: 3,
    title: 'The Long March',
    subtitle: 'Chapter 3 · Endurance Trail',
    description:
      'Twenty milestones of recovery, denial, and sustained pressure—the first long chapter of a much longer Journey.',
    totalNodes: JOURNEY_LATER_CHAPTER_NODE_COUNTS[JOURNEY_CHAPTER_3_ID],
    finalReward: 'Long March Seal',
    nextChapterCopy: 'Clear The Long March to reveal what comes next on the Journey.',
    releaseStatus: 'playable',
    unlockRequiresChapterId: JOURNEY_CHAPTER_2_ID,
    nodes: [], // filled in place by registerJourneyChapterNodes (journeyLaterChapters.ts)
  },
  {
    chapterId: JOURNEY_CHAPTER_4_ID,
    chapterNumber: 4,
    title: 'The Pressure Circuit',
    subtitle: 'Chapter 4 · Sustained Pressure',
    description:
      'Twenty-four laps of squeeze, denial, and defensive control—Fritz repeats the same pressure until your reads hold or break.',
    totalNodes: JOURNEY_LATER_CHAPTER_NODE_COUNTS[JOURNEY_CHAPTER_4_ID],
    finalReward: 'Pressure Circuit Crest',
    nextChapterCopy: 'Clear The Pressure Circuit to reveal what comes next on the Journey.',
    releaseStatus: 'playable',
    unlockRequiresChapterId: JOURNEY_CHAPTER_3_ID,
    nodes: [], // filled in place by registerJourneyChapterNodes (journeyLaterChapters.ts)
  },
  {
    chapterId: JOURNEY_CHAPTER_5_ID,
    chapterNumber: 5,
    title: 'The Iron Mile',
    subtitle: 'Chapter 5 · Endgame Control',
    description:
      'Twenty-four closeout trials—protect leads, deny swings, and finish clean when the race sits inside the final mile.',
    totalNodes: JOURNEY_LATER_CHAPTER_NODE_COUNTS[JOURNEY_CHAPTER_5_ID],
    finalReward: 'Iron Mile Crest',
    nextChapterCopy: 'Clear The Iron Mile to reveal what comes next on the Journey.',
    releaseStatus: 'playable',
    unlockRequiresChapterId: JOURNEY_CHAPTER_4_ID,
    nodes: [], // filled in place by registerJourneyChapterNodes (journeyLaterChapters.ts)
  },
  {
    chapterId: JOURNEY_CHAPTER_6_ID,
    chapterNumber: 6,
    title: 'The Master Table',
    subtitle: 'Chapter 6 · Disciplined Mastery',
    description:
      'Sixteen seats of Master Fritz, patience reads, and clean closeouts—the deepest table on the Journey so far.',
    totalNodes: JOURNEY_LATER_CHAPTER_NODE_COUNTS[JOURNEY_CHAPTER_6_ID],
    finalReward: 'Master Table Crest',
    nextChapterCopy: 'Clear The Master Table to reveal what comes next on the Journey.',
    releaseStatus: 'playable',
    unlockRequiresChapterId: JOURNEY_CHAPTER_5_ID,
    nodes: [], // filled in place by registerJourneyChapterNodes (journeyLaterChapters.ts)
  },
];

const CHAPTER_BY_ID = new Map(JOURNEY_CHAPTER_DEFINITIONS.map((chapter) => [chapter.chapterId, chapter]));

const LATER_CHAPTER_IDS = Object.keys(JOURNEY_LATER_CHAPTER_NODE_COUNTS) as Array<keyof typeof JOURNEY_LATER_CHAPTER_NODE_COUNTS>;
const LATER_NODE_IDS_BY_CHAPTER = new Map<string, string[]>(LATER_CHAPTER_IDS.map((id) => [id, laterChapterNodeIds(id)]));
const CHAPTER_ID_BY_LATER_NODE_ID = new Map<string, string>(
  [...LATER_NODE_IDS_BY_CHAPTER].flatMap(([chapterId, ids]) => ids.map((id) => [id, chapterId] as const)),
);

let laterChaptersLoaded = false;
let loadPromise: Promise<void> | null = null;
const registrationListeners = new Set<() => void>();

// Chapter One's nodes are static. Later chapters' nodes appear when registered, so these are rebuilt on registration.
const CH1_NODES = JOURNEY_CHAPTER_DEFINITIONS[0]!.nodes;
let nodeById = new Map<string, JourneyNode>(CH1_NODES.map((node) => [node.id, node]));

/** Fill a later chapter's definition in place (same array object, so anything already holding the definition sees it). */
export function registerJourneyChapterNodes(chapterId: string, nodes: readonly JourneyNode[]): void {
  const chapter = CHAPTER_BY_ID.get(chapterId);
  if (!chapter || !LATER_NODE_IDS_BY_CHAPTER.has(chapterId) || chapter.nodes.length > 0) return;
  chapter.nodes.push(...nodes);
  for (const node of nodes) nodeById.set(node.id, node);
  if (LATER_CHAPTER_IDS.every((id) => CHAPTER_BY_ID.get(id)!.nodes.length > 0)) laterChaptersLoaded = true;
  for (const listener of registrationListeners) listener();
}

/** Run `listener` whenever later-chapter nodes are registered (derived registries rebuild themselves). */
export function onJourneyChapterNodesRegistered(listener: () => void): void {
  registrationListeners.add(listener);
}

export const areJourneyLaterChaptersLoaded = (): boolean => laterChaptersLoaded;

/**
 * Load Chapters 2-6's node data. Idempotent; resolves once registered. The Journey screen imports it statically, so inside that
 * screen the data is there synchronously; this is for callers in the always-loaded code that need it earlier.
 */
export function loadJourneyLaterChapters(): Promise<void> {
  if (laterChaptersLoaded) return Promise.resolve();
  loadPromise ??= import('./journeyLaterChapters.ts').then(
    () => undefined,
    (err) => {
      loadPromise = null; // a failed chunk load can be retried
      throw err;
    },
  );
  return loadPromise;
}

/** True when `nodeId` is a real Chapter 2-6 node whose data is not loaded yet (so a lookup miss means "not yet", not "unknown"). */
export function isJourneyNodeDataPending(nodeId: string): boolean {
  return !laterChaptersLoaded && CHAPTER_ID_BY_LATER_NODE_ID.has(nodeId) && !nodeById.has(nodeId);
}

/** The ids of a chapter's nodes, known even before a later chapter's data is loaded. */
export function getChapterNodeIds(chapter: JourneyChapterDefinition): readonly string[] {
  return LATER_NODE_IDS_BY_CHAPTER.get(chapter.chapterId) ?? chapter.nodes.map((node) => node.id);
}

export function getJourneyChapterById(chapterId: string): JourneyChapterDefinition | null {
  return CHAPTER_BY_ID.get(chapterId) ?? null;
}

/**
 * The node, or null. Chapter 2-6 nodes are null until their data is registered; a miss for one of those ids starts the load, so
 * a retry works (see isJourneyNodeDataPending, which callers use to tell "not loaded yet" from "no such node").
 */
export function getJourneyNodeById(nodeId: string): JourneyNode | null {
  const node = nodeById.get(nodeId);
  if (node) return node;
  if (isJourneyNodeDataPending(nodeId)) void loadJourneyLaterChapters().catch(() => undefined);
  return null;
}

export function getJourneyChapterForNode(nodeId: string): JourneyChapterDefinition | null {
  const node = getJourneyNodeById(nodeId);
  if (node) return getJourneyChapterById(node.chapterId);
  const laterChapterId = CHAPTER_ID_BY_LATER_NODE_ID.get(nodeId);
  return laterChapterId ? getJourneyChapterById(laterChapterId) : null;
}

export function getAllJourneyNodeIds(): string[] {
  return JOURNEY_CHAPTER_DEFINITIONS.flatMap((chapter) => getChapterNodeIds(chapter));
}

export function createEmptyChapterProgress(): JourneyChapterProgress {
  return {
    completedNodeIds: [],
    lastVisitedNodeId: null,
    completedAt: null,
    completionCelebrated: false,
  };
}

export function getChapterProgressRecord(
  progress: JourneyProgress,
  chapterId: string,
): JourneyChapterProgress {
  return progress.chapters[chapterId] ?? createEmptyChapterProgress();
}

export function isChapterFullyComplete(chapterId: string, progress: JourneyProgress): boolean {
  const chapter = getJourneyChapterById(chapterId);
  const nodeIds = chapter ? getChapterNodeIds(chapter) : [];
  if (!chapter || nodeIds.length === 0) return false;
  const chapterProgress = getChapterProgressRecord(progress, chapterId);
  if (chapterProgress.completedAt) return true;
  return nodeIds.every((id) => chapterProgress.completedNodeIds.includes(id));
}

export function isPreviousChapterComplete(
  chapter: JourneyChapterDefinition,
  progress: JourneyProgress,
): boolean {
  if (!chapter.unlockRequiresChapterId) return true;
  return isChapterFullyComplete(chapter.unlockRequiresChapterId, progress);
}

export function getChapterRuntimeStatus(
  chapter: JourneyChapterDefinition,
  progress: JourneyProgress,
): JourneyChapterRuntimeStatus {
  if (!isPreviousChapterComplete(chapter, progress)) return 'locked';

  if (chapter.releaseStatus === 'playable') {
    if (isChapterFullyComplete(chapter.chapterId, progress)) return 'completed';
    const chapterProgress = getChapterProgressRecord(progress, chapter.chapterId);
    if (chapterProgress.completedNodeIds.length > 0) return 'in_progress';
    return chapter.chapterNumber === 1 ? 'in_progress' : 'available';
  }

  if (chapter.releaseStatus === 'coming_soon') return 'coming_soon';
  return 'locked';
}

export function getChapterRuntimeStatusLabel(status: JourneyChapterRuntimeStatus): string {
  if (status === 'completed') return 'Completed';
  if (status === 'in_progress') return 'In Progress';
  if (status === 'available') return 'Available';
  if (status === 'coming_soon') return 'Coming Soon';
  return 'Locked';
}

/**
 * Chapter One slice: Chapters 2–6 keep their content and stay in the registry (validation, content
 * descriptors and tests still cover them) but are not surfaced — no tabs, no teaser, not selectable,
 * and excluded from progress summaries. Flip to `false` to surface them again.
 */
export const JOURNEY_CHAPTER_ONE_SLICE = true;

export function isJourneyChapterVisible(chapter: JourneyChapterDefinition): boolean {
  return !JOURNEY_CHAPTER_ONE_SLICE || chapter.chapterNumber === 1;
}

export function getVisibleJourneyChapterDefinitions(): JourneyChapterDefinition[] {
  return JOURNEY_CHAPTER_DEFINITIONS.filter(isJourneyChapterVisible);
}

/** The last chapter a player can reach today: clearing it ends the Journey for now, so its completion must not point at a chapter that is not there. */
export function isFinalVisibleJourneyChapter(chapter: JourneyChapterDefinition): boolean {
  const visible = getVisibleJourneyChapterDefinitions();
  return visible.length > 0 && visible[visible.length - 1]!.chapterId === chapter.chapterId;
}

export function getPlayableChapterDefinitions(): JourneyChapterDefinition[] {
  return JOURNEY_CHAPTER_DEFINITIONS.filter(
    (chapter) => chapter.releaseStatus === 'playable' && isJourneyChapterVisible(chapter),
  );
}

export function isPlayableChapterId(chapterId: string): boolean {
  const chapter = getJourneyChapterById(chapterId);
  return chapter?.releaseStatus === 'playable' && isJourneyChapterVisible(chapter);
}

export function getChapterReleaseStatusLabel(status: JourneyChapterReleaseStatus): string {
  if (status === 'playable') return 'Playable';
  if (status === 'coming_soon') return 'Coming Soon';
  return 'Locked';
}
