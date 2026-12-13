import { describe, expect, it } from 'vitest';
import { describeJoinFailure } from './joinErrorCopy';
import { EQUIV_NAMES, EQUIV_RAW_INPUTS, EQUIV_SOURCES } from './joinErrorCopy.equivalenceGrid';
import snapshot from './joinErrorCopy.equivalence.snapshot.json';

/**
 * Frozen-output equivalence: every (raw input x source x inviter name) combination must keep
 * producing the exact kind / retryable / message recorded in the snapshot, so the copy tables can
 * be restructured without changing what a player reads.
 *
 * Provenance: the snapshot was generated from the Track C joinErrorCopy and was compared earlier
 * against the pre-rewrite version across the grid. The single difference found was
 * source 'spectate' + already_queued: the pre-rewrite `default: return null` skipped the shared
 * handling there, the rewrite answers kind 'already_queued', retryable false,
 * 'That game can’t be joined this way. Ask the host to send a new invite.' Production cannot reach
 * it (the server never answers a spectate with already_queued), so the snapshot pins the rewrite.
 */
describe('joinErrorCopy equivalence snapshot', () => {
  it('covers the full grid', () => {
    expect(snapshot.rows).toHaveLength(EQUIV_RAW_INPUTS.length);
    expect(EQUIV_RAW_INPUTS.length * EQUIV_SOURCES.length * EQUIV_NAMES.length).toBeGreaterThan(2000);
  });

  it('reproduces the frozen kind, retryable and message for every combination', () => {
    const mismatches: string[] = [];
    EQUIV_RAW_INPUTS.forEach((raw, ri) => {
      let col = 0;
      for (const source of EQUIV_SOURCES) {
        for (const inviterName of EQUIV_NAMES) {
          const [kind, retry, idx] = snapshot.rows[ri][col++].split(':');
          const got = describeJoinFailure(raw, { source, inviterName } as never);
          const want = { kind, retryable: retry === '1', message: snapshot.messages[Number(idx)] };
          if (JSON.stringify(got) !== JSON.stringify(want)) {
            mismatches.push(`${String(raw)} / ${source} / ${inviterName}: ${JSON.stringify(got)} != ${JSON.stringify(want)}`);
          }
        }
      }
    });
    expect(mismatches).toEqual([]);
  });

  it('keeps the documented unreachable spectate + already_queued answer', () => {
    expect(describeJoinFailure('already_queued', { source: 'spectate' })).toEqual({
      kind: 'already_queued',
      retryable: false,
      message: 'That game can’t be joined this way. Ask the host to send a new invite.',
    });
  });
});
