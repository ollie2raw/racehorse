import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Chapters 2-6's node data is not in the entry bundle: it is registered on demand. These tests build a FRESH module graph (the
 * shared test setup registers the data for every other test), so they see what the always-loaded code sees before the Journey
 * screen has loaded, and what it sees after.
 */
async function fresh() {
  vi.resetModules();
  const chapters = await import('./journeyChapters');
  return chapters;
}

const LATER = ['ch2-high-line', 'ch3-long-march', 'ch4-pressure-circuit', 'ch5-iron-mile', 'ch6-master-table'] as const;

beforeEach(() => {
  window.localStorage.clear();
});

describe('before Chapters 2-6 are loaded', () => {
  it('their definitions are in place with no nodes, and Chapter One is whole', async () => {
    const c = await fresh();
    expect(c.areJourneyLaterChaptersLoaded()).toBe(false);
    expect(c.JOURNEY_CHAPTER_DEFINITIONS.map((chapter) => chapter.chapterNumber)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(c.getJourneyChapterById('ch1-fritz-trail')!.nodes.length).toBe(9);
    for (const id of LATER) {
      const chapter = c.getJourneyChapterById(id)!;
      expect(chapter.nodes).toHaveLength(0);
      expect(chapter.totalNodes).toBeGreaterThan(0);
    }
  });

  it('id-based questions answer exactly as with the data loaded', async () => {
    const full = await fresh();
    await full.loadJourneyLaterChapters();
    const loadedIds = full.getAllJourneyNodeIds();

    const c = await fresh();
    expect(c.getAllJourneyNodeIds()).toEqual(loadedIds);
    expect(c.getJourneyChapterForNode('ch4-n07')?.chapterId).toBe('ch4-pressure-circuit');
    // a chapter whose nodes are all recorded complete is complete, loaded or not
    const progress = {
      version: 2,
      activeChapterId: 'ch2-high-line',
      chapters: { 'ch2-high-line': { completedNodeIds: loadedIds.filter((id) => id.startsWith('ch2-')), lastVisitedNodeId: null, completedAt: null, completionCelebrated: false } },
      updatedAt: '',
    } as never;
    expect(c.isChapterFullyComplete('ch2-high-line', progress)).toBe(true);
    expect(c.isChapterFullyComplete('ch3-long-march', progress)).toBe(false);
  });

  it('a lookup of a later-chapter node is a safe miss that starts the load, and the miss is distinguishable from "no such node"', async () => {
    const c = await fresh();
    expect(c.isJourneyNodeDataPending('ch2-n01')).toBe(true);
    expect(c.isJourneyNodeDataPending('ch2-n99')).toBe(false);
    expect(c.isJourneyNodeDataPending('nope')).toBe(false);
    expect(c.getJourneyNodeById('ch2-n01')).toBeNull();
    await c.loadJourneyLaterChapters(); // the same promise the lookup started
    expect(c.getJourneyNodeById('ch2-n01')?.id).toBe('ch2-n01');
    expect(c.isJourneyNodeDataPending('ch2-n01')).toBe(false);
  });
});

describe('after the load', () => {
  it('is idempotent and fills the SAME definition objects in place', async () => {
    const c = await fresh();
    const chapterTwo = c.getJourneyChapterById('ch2-high-line')!;
    await c.loadJourneyLaterChapters();
    await c.loadJourneyLaterChapters();
    expect(c.areJourneyLaterChaptersLoaded()).toBe(true);
    expect(c.getJourneyChapterById('ch2-high-line')).toBe(chapterTwo);
    expect(chapterTwo.nodes.length).toBe(chapterTwo.totalNodes);
  });

  it('the manifest in the entry bundle matches the real data exactly (counts, ids, order, chapter)', async () => {
    const c = await fresh();
    await c.loadJourneyLaterChapters();
    for (const id of LATER) {
      const chapter = c.getJourneyChapterById(id)!;
      expect(chapter.totalNodes, id).toBe(chapter.nodes.length);
      expect(c.getChapterNodeIds(chapter), id).toEqual(chapter.nodes.map((node) => node.id));
      expect(chapter.nodes.every((node) => node.chapterId === id), id).toBe(true);
    }
  });

  it('the content registry is rebuilt from the complete definitions, identical to a graph that had the data from the start', async () => {
    vi.resetModules();
    await import('./journeyLaterChapters');
    const complete = await import('./journeyContentResolver');
    const expected = complete.getAllJourneyContentDescriptors().map((d) => d.nodeId);
    const lessons = complete.getAllJourneyLessonDefinitions().map((d) => d.id);
    expect(expected.length).toBeGreaterThan(9);

    vi.resetModules();
    const chapters = await import('./journeyChapters');
    const resolver = await import('./journeyContentResolver');
    expect(resolver.getAllJourneyContentDescriptors()).toHaveLength(9); // only Chapter One until the rest registers
    expect(resolver.resolveJourneyContent('ch2-n01').kind).toBe('missing');
    await chapters.loadJourneyLaterChapters();
    expect(resolver.getAllJourneyContentDescriptors().map((d) => d.nodeId)).toEqual(expected);
    expect(resolver.getAllJourneyLessonDefinitions().map((d) => d.id)).toEqual(lessons);
    expect(resolver.resolveJourneyContent('ch2-n01').kind).toBe('found');
    expect(resolver.getCanonicalJourneyNodeIds()).toEqual(expected);
  });
});

describe('boot-time completion recovery never discards a record for a node that is only not loaded yet', () => {
  it('keeps it pending and starts the load; the lookup then works', async () => {
    vi.resetModules();
    const removed = vi.fn();
    vi.doMock('./journeyPendingCompletions', () => ({
      listPendingCompletions: () => [{ key: 'k1', record: { attemptId: 'a1', nodeId: 'ch2-n01' } }],
      removePendingCompletionByKey: removed,
    }));
    vi.doMock('./journeyAttempts', () => ({
      findJourneyAttempt: () => ({ attemptId: 'a1', nodeId: 'ch2-n01', outcome: 'won' }),
    }));
    const chapters = await import('./journeyChapters');
    const { recoverPendingJourneyCompletions } = await import('./journeyCompletionRecovery');
    expect(chapters.areJourneyLaterChaptersLoaded()).toBe(false);
    const result = recoverPendingJourneyCompletions();
    expect(result).toEqual({ applied: 0, cleared: 0, pending: 1 });
    expect(removed).not.toHaveBeenCalled();
    await chapters.loadJourneyLaterChapters();
    expect(chapters.getJourneyNodeById('ch2-n01')).not.toBeNull();
    vi.doUnmock('./journeyPendingCompletions');
    vi.doUnmock('./journeyAttempts');
  });
});
