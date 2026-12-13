// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/useAuth';
import { settleJourneyAttempt, startJourneyAttempt, type JourneyAttemptTerminalState } from './journeyAttempts';
import { markJourneyNodeCompleted } from './journeyStorage';
import RacehorseJourneyScreen from './RacehorseJourneyScreen';

/** The rivalry block on the mission sheet, through the real screen and the real attempt log. */

const DOT = 'ch1-n02';
let clock = Date.parse('2026-12-01T10:00:00Z');

function play(outcome: JourneyAttemptTerminalState, rival = 'Dot', nodeId = DOT) {
  clock += 60_000;
  vi.setSystemTime(clock);
  const attempt = startJourneyAttempt({ nodeId, kind: 'match', detail: { rival } });
  settleJourneyAttempt(attempt.attemptId, outcome);
}

async function openSheet(label: RegExp) {
  render(<RacehorseJourneyScreen onBack={vi.fn()} />, { wrapper: AuthProvider });
  fireEvent.click(await screen.findByLabelText(label));
  return within(await screen.findByRole('dialog'));
}

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  markJourneyNodeCompleted('ch1-n07');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Journey mission sheet rivalry block', () => {
  it('says first meeting with no chips before any match', async () => {
    const sheet = await openSheet(/^Dot’s Table,/);
    expect(sheet.getByText('Your record vs Dot')).toBeTruthy();
    expect(sheet.getByText('First meeting. Dot hasn’t played you yet.')).toBeTruthy();
    expect(sheet.queryByRole('group')).toBeNull();
    expect(sheet.getByRole('button', { name: 'Play' })).toBeTruthy();
  });

  it('shows the record, newest-first chips and a lead hint', async () => {
    play('lost');
    play('won');
    play('won');
    const sheet = await openSheet(/^Dot’s Table,/);
    expect(sheet.getByText('2–1')).toBeTruthy();
    expect(sheet.getByText('on this device')).toBeTruthy();
    const group = sheet.getByRole('group', { name: 'Last results, newest first: won, won, lost' });
    expect(group.textContent).toBe('WWL');
    expect(sheet.getByText('You lead 2–1. Beat Dot to extend it.')).toBeTruthy();
    expect(sheet.getByRole('button', { name: 'Play' })).toBeTruthy();
  });

  it('shows the trailing hint and Try again after the last loss', async () => {
    play('won');
    play('lost');
    play('lost');
    const sheet = await openSheet(/^Dot’s Table,/);
    expect(sheet.getByText('1–2')).toBeTruthy();
    expect(sheet.getByText('Dot leads 2–1. Win to level it.')).toBeTruthy();
    expect(sheet.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('shows the tie hint', async () => {
    play('lost');
    play('won');
    const sheet = await openSheet(/^Dot’s Table,/);
    expect(sheet.getByText('All square at 1–1. Next win breaks the tie.')).toBeTruthy();
    expect(sheet.getByRole('group', { name: 'Last results, newest first: won, lost' })).toBeTruthy();
  });

  it('keeps only the five newest chips', async () => {
    for (const o of ['lost', 'lost', 'won', 'lost', 'won', 'won', 'lost'] as const) play(o);
    const sheet = await openSheet(/^Dot’s Table,/);
    expect(sheet.getByRole('group').textContent).toBe('LWWLW');
  });

  it('ignores abandoned and unfinished attempts, and other rivals', async () => {
    play('abandoned');
    play('won', 'Marlow');
    startJourneyAttempt({ nodeId: DOT, kind: 'match', detail: { rival: 'Dot' } });
    const sheet = await openSheet(/^Dot’s Table,/);
    expect(sheet.getByText('First meeting. Dot hasn’t played you yet.')).toBeTruthy();
    expect(sheet.queryByRole('group')).toBeNull();
  });

  it('says beaten with no record when the node is complete but has no attempts', async () => {
    markJourneyNodeCompleted(DOT);
    const sheet = await openSheet(/^Dot’s Table,/);
    expect(sheet.getByText('Beaten. No match record on this device.')).toBeTruthy();
    expect(sheet.queryByRole('group')).toBeNull();
  });

  it('shows no block on a node without a rival', async () => {
    const sheet = await openSheet(/^Read the Gate,/);
    expect(sheet.queryByText(/Your record vs/)).toBeNull();
  });

  it('keys Try again to this node only: a loss on another stage of the same rival does not relabel it', async () => {
    markJourneyNodeCompleted('ch1-n08'); // unlocks Open Book, so the CTA is Play, not Locked
    play('lost', 'Marlow', 'ch1-n12');
    const sheet = await openSheet(/^Open Book,/);
    expect(sheet.getByText('Your record vs Marlow')).toBeTruthy();
    expect(sheet.getByText('0–1')).toBeTruthy(); // the rival total spans stages
    expect(sheet.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(sheet.getByRole('button', { name: 'Play' })).toBeTruthy();
  });

  it('says Try again on the node where the last result was a loss', async () => {
    markJourneyNodeCompleted('ch1-n08'); // unlocks Open Book
    play('lost', 'Marlow', 'ch1-n04');
    const sheet = await openSheet(/^Open Book,/);
    expect(sheet.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('promises no next match on a completed node: score and chips only, no lead/trail hint', async () => {
    play('won');
    markJourneyNodeCompleted(DOT);
    const sheet = await openSheet(/^Dot’s Table,/);
    expect(sheet.getByText('1–0')).toBeTruthy();
    expect(sheet.queryByText(/to extend it|to level it|All square/)).toBeNull();
  });
});
