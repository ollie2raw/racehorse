// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RushResultsView } from './RushResultsView';
import type { PuzzleRushCompleteResponse } from './types';

const completion = {
  ok: true,
  replayed: false,
  run: { runDate: '2026-09-28', status: 'completed', totalScore: 321, puzzlesSolved: 4, invalidatedReason: null },
} as unknown as PuzzleRushCompleteResponse;

function setNav(patch: Record<string, unknown>) {
  for (const [k, v] of Object.entries(patch)) {
    Object.defineProperty(navigator, k, { value: v, configurable: true, writable: true });
  }
}
const view = () =>
  render(
    <RushResultsView completion={completion} completeError={null} clientTally={10} results={[]} stages={[]}
      reportFailures={0} onPlayAgain={() => {}} onBack={() => {}} />,
  );

afterEach(() => setNav({ share: undefined, clipboard: undefined }));

describe('RushResultsView share label', () => {
  it('native share success says Shared, never Copied', async () => {
    setNav({ share: vi.fn().mockResolvedValue(undefined) });
    view();
    fireEvent.click(screen.getByRole('button', { name: 'Share result' }));
    expect(await screen.findByRole('button', { name: 'Shared' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull();
  });
  it('dismissed native sheet leaves the label alone', async () => {
    setNav({ share: vi.fn().mockRejectedValue(Object.assign(new Error('x'), { name: 'AbortError' })) });
    view();
    fireEvent.click(screen.getByRole('button', { name: 'Share result' }));
    await Promise.resolve();
    expect(screen.getByRole('button', { name: 'Share result' })).toBeInTheDocument();
  });
  it('clipboard success says Copied; refusal says Couldn’t copy', async () => {
    setNav({ clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    view();
    fireEvent.click(screen.getByRole('button', { name: 'Share result' }));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });
  it('failure label', async () => {
    setNav({ clipboard: { writeText: vi.fn().mockRejectedValue(new Error('no')) } });
    view();
    fireEvent.click(screen.getByRole('button', { name: 'Share result' }));
    expect(await screen.findByRole('button', { name: /Couldn.t copy/ })).toBeInTheDocument();
  });
});
