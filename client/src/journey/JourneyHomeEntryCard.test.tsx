// @vitest-environment jsdom
/**
 * Only Chapter One ships (JOURNEY_CHAPTER_ONE_SLICE). Finishing it must never read as the whole campaign being cleared.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getJourneyChapterById } from './journeyChapters';
import { markJourneyNodeCompleted } from './journeyStorage';
import { setJourneyStorageUser } from './journeyStorageScope';
import { JourneyHomeEntryCard } from './JourneyHomeEntryCard';

const chapterOneNodeIds = () => getJourneyChapterById('ch1-fritz-trail')!.nodes.map((node) => node.id);

function complete(ids: string[]) {
  for (const id of ids) markJourneyNodeCompleted(id);
}

function cardText() {
  const { container } = render(<JourneyHomeEntryCard onNavigate={() => {}} />);
  return container.textContent ?? '';
}

beforeEach(() => {
  window.localStorage.clear();
  setJourneyStorageUser(null);
});
afterEach(cleanup);

describe('JourneyHomeEntryCard', () => {
  it('with Chapter One fully complete, does not claim the whole campaign is done', () => {
    complete(chapterOneNodeIds());
    const text = cardText();
    expect(text).not.toMatch(/all six chapters/i);
    expect(text).not.toMatch(/campaign complete/i);
    expect(text).not.toMatch(/\bsix\b/i);
  });

  it('with Chapter One fully complete, says something true: Chapter One is done', () => {
    complete(chapterOneNodeIds());
    expect(cardText()).toMatch(/chapter (one|1)/i);
  });

  it('with Chapter One partly done, offers Continue and names the chapter in progress', () => {
    complete(chapterOneNodeIds().slice(0, 2));
    const text = cardText();
    expect(text).toMatch(/Continue Journey/);
    expect(text).toMatch(/Chapter 1/);
    expect(text).not.toMatch(/all six chapters|campaign complete/i);
  });

  it('with nothing played, offers Start and names Chapter 1', () => {
    const text = cardText();
    expect(text).toMatch(/Start Journey/);
    expect(text).toMatch(/Chapter 1/);
    expect(text).toMatch(/0%/);
    expect(text).not.toMatch(/all six chapters|campaign complete/i);
  });
});
