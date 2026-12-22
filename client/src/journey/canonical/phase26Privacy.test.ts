import { describe, expect, it } from 'vitest';
import { checkCanonicalPositionCertificate, type CanonicalPositionCertificateV1 } from './canonicalPosition.ts';
import { buildClaims, evaluateOwnTurn, projectPlayerView } from './exactFactEvaluator.ts';
import { buildPlayerPayloadUnchecked } from './playerPayload.internal.ts';
import { toPlayerPayload } from './playerPayload.ts';
import { tileMentions, validateAndSnapshot, validateGradedPositionCore, type GradedPositionRecord } from './positionReviewGate.internal.ts';
import type { GameState, Tile } from '@racehorse/game-core';
import { snapshotUntrusted } from './safeSnapshot.ts';
import { depsFor, draft, approved, codes, cert } from './phase26TestKit.ts';


describe('M4: tile-mention lint', () => {
  it.each<[string, string[]]>([
    ['3-4', ['3-4']], ['3|4', ['3-4']], ['3/4', ['3-4']], ['3:4', ['3-4']], ['3 - 4', ['3-4']], ['3 / 4', ['3-4']], ['4-3', ['3-4']], ['3–4', ['3-4']],
    ['6-6', ['6-6']], ['0-0', ['0-0']], ['three-four', ['3-4']], ['Three-Four', ['3-4']], ['six-six', ['6-6']], ['blank-six', ['0-6']], ['double six', ['6-6']], ['double-five', ['5-5']], ['Double Blank', ['0-0']],
    ['Play the 6-6, then the 5|2.', ['2-5', '6-6']], ['It is the 3-4.', ['3-4']], ['(3-4)', ['3-4']], ['"4:3"', ['3-4']],
    ['３-４', ['3-4']], ['３／４', ['3-4']], ['３：４', ['3-4']], ['six‑six', ['6-6']],
  ])('finds %j', (text, expected) => {
    expect(tileMentions(text).sort()).toEqual(expected);
  });
  it.each([
    'You score 15 points.', 'Pass at 12:30.', 'At 1:30 it is late.', 'The date is 1/2/2024.', 'Version 3.4-5.', 'A score of 7-4.', 'Room 3-4-5.', 'About 3.5-4 seconds.', 'Round 7/8.',
    'Open ends total 10.', 'one two three', 'six four', 'one or two', 'a three-point play', 'a four-way split', 'the sixth-seventh', 'He scored 30-5.', 'Phone 555-1234.', 'Tiles 3, 4 and 5.',
    'forty-six', 'twenty-four', 'six-pack', 'nine-six',
  ])('does not flag the unrelated %j', (text) => {
    expect(tileMentions(text)).toEqual([]);
  });
  it('documented limits: space-separated words and described tiles are NOT found', () => {
    expect(tileMentions('the six and the four')).toEqual([]);
    expect(tileMentions('six four')).toEqual([]);
  });
  it('a fraction or score that looks like a tile IS flagged (documented false positive)', () => {
    expect(tileMentions('3/4 of the tiles')).toEqual(['3-4']);
  });
  it('narrative with fullwidth or other-script digits is treated as containing a figure', () => {
    const record = approved();
    for (const text of ['You hold ６ tiles.', 'You hold ٦ tiles.', 'You hold ६ tiles.']) {
      const bad = { ...record, copy: [{ kind: 'narrative', text }] } as GradedPositionRecord;
      expect(codes(bad)).toContain('COPY_NARRATIVE_NOT_UNGRADED');
    }
  });
});

describe('hidden information, with a tile that is genuinely hidden', () => {
  const certificate = cert('s667i12');
  const state = checkCanonicalPositionCertificate(structuredClone(certificate)).replayed!;
  const viewerId = certificate.viewerId;
  const opponentId = certificate.playerIds.find((p) => p !== viewerId)!;
  const key = (t: { low: number; high: number }) => `${Math.min(t.low, t.high)}-${Math.max(t.low, t.high)}`;
  const boardTiles = new Set([...(state.board?.mainLine ?? []).map((p) => key(p.tile)), ...(state.board?.hubDoubles ?? []).flatMap((h) => h.branches.flatMap((b) => (b ? b.tiles.map((p) => key(p.tile)) : [])))]);
  const rack = new Set(state.players[viewerId].hand.map(key));
  const hiddenInOpponentHand = state.players[opponentId].hand.map(key).filter((k) => !boardTiles.has(k) && !rack.has(k));
  const hiddenInPile = state.boneyard.map(key).filter((k) => !boardTiles.has(k) && !rack.has(k));
  const hidden = hiddenInOpponentHand[0];
  const reps = (k: string) => {
    const [a, b] = k.split('-').map(Number);
    const word = ['blank', 'one', 'two', 'three', 'four', 'five', 'six'];
    return [`${a}-${b}`, `${b}-${a}`, `${a}|${b}`, `${a}/${b}`, `${a}:${b}`, `${a} - ${b}`, `${word[a]}-${word[b]}`, `{"low":${a},"high":${b}}`, `{"low":${b},"high":${a}}`];
  };

  it('the chosen tile really is hidden: held by the opponent, not on the board, not in the viewer rack', () => {
    expect(hidden).toBeDefined();
    expect(boardTiles.has(hidden)).toBe(false);
    expect(rack.has(hidden)).toBe(false);
    expect(state.players[opponentId].hand.map(key)).toContain(hidden);
    expect(state.players[viewerId].hand.map(key)).not.toContain(hidden);
  });

  it('copy that names it, in any common notation, is rejected as a disclosure', () => {
    const [a, b] = hidden.split('-').map(Number);
    const word = ['blank', 'one', 'two', 'three', 'four', 'five', 'six'];
    for (const mention of [`${a}-${b}`, `${b}-${a}`, `${a}|${b}`, `${a}/${b}`, `${a}:${b}`, `${a} - ${b}`, `${word[a]}-${word[b]}`]) {
      const record = approved(draft({ copy: [{ kind: 'fact', text: `Your opponent holds ${mention}.`, claimIds: ['C2#0-1@left'] }] }));
      expect(codes(record), mention).toContain('COPY_DISCLOSES_HIDDEN_TILE');
    }
    // and a fullwidth spelling is caught by NFKC normalisation
    const wide = hidden.replace(/\d/g, (d) => String.fromCharCode(0xff10 + Number(d))).replace('-', '／');
    expect(codes(approved(draft({ copy: [{ kind: 'fact', text: `Your opponent holds ${wide}.`, claimIds: ['C2#0-1@left'] }] })))).toContain('COPY_DISCLOSES_HIDDEN_TILE');
  });

  it('the approved payload never states which unseen tile the opponent holds', () => {
    const record = approved();
    const { snapshot } = validateAndSnapshot(record, depsFor(record));
    const payload = buildPlayerPayloadUnchecked(snapshot!);
    // The set of unseen identities is public by construction (everything not on the board and not in your rack), so it is the one
    // place a hidden tile's name may legitimately appear. Everything else must not mention it.
    const { unseenIdentities, ...restOfView } = payload.view as unknown as Record<string, unknown>;
    expect(unseenIdentities).toContain(hidden);
    const outside = JSON.stringify({ ...payload, view: restOfView });
    for (const form of reps(hidden)) expect(outside, form).not.toContain(form);
    // the holder is not named: no field maps a tile to the opponent, the pile or the locked tiles
    expect(Object.keys(payload.view)).not.toEqual(expect.arrayContaining(['opponentHand', 'boneyard', 'deadTiles']));
  });

  it('moving the hidden tile between the opponent hand and the draw pile changes nothing a player can see', () => {
    const moved = structuredClone(state) as GameState;
    const pileIndex = moved.boneyard.findIndex((t, i) => i < moved.boneyard.length - moved.deadTiles.length && !boardTiles.has(key(t)) && !rack.has(key(t)));
    expect(pileIndex).toBeGreaterThanOrEqual(0);
    const handIndex = moved.players[opponentId].hand.findIndex((t) => key(t) === hidden);
    const swap = moved.players[opponentId].hand[handIndex];
    (moved.players[opponentId].hand as Tile[])[handIndex] = moved.boneyard[pileIndex];
    (moved.boneyard as Tile[])[pileIndex] = swap;
    expect(moved.players[opponentId].hand.map(key)).not.toContain(hidden);

    const original = approved();
    const alt: GradedPositionRecord = {
      ...original,
      evaluatorClaims: buildClaims(evaluateOwnTurn(moved, viewerId)),
      playerView: projectPlayerView(moved, viewerId),
    };
    const a = buildPlayerPayloadUnchecked(validateAndSnapshot(original, depsFor(original)).snapshot!);
    const b = buildPlayerPayloadUnchecked(snapshotUntrusted<GradedPositionRecord>(alt));
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });

  it('a rejected record never yields a payload, and the rejection text does not name the hidden tile', () => {
    const tampered = approved() as unknown as Record<string, any>;
    tampered.certificate.authored.players[opponentId].hand.pop(); // corrupt the hidden half of the certificate
    const outcomes = [toPlayerPayload(tampered), toPlayerPayload({ ...approved(), copy: 'nope' }), toPlayerPayload(null), toPlayerPayload(approved())];
    for (const outcome of outcomes) {
      expect(outcome.ok).toBe(false);
      expect(Object.keys(outcome).sort()).toEqual(['failureCodes', 'ok']); // codes only, no free-text details
      const text = JSON.stringify(outcome);
      for (const form of reps(hidden)) expect(text, form).not.toContain(form);
    }
  });

  it('the gate reduces a bad certificate to a code: the checker detail (which DOES echo the replayed opponent hand) never reaches the gate result', () => {
    const tampered = approved() as unknown as Record<string, any>;
    tampered.certificate.authored.players[opponentId].hand.pop();
    const gate = validateGradedPositionCore(tampered, depsFor(tampered));
    expect(gate.failures.map((f) => f.code)).toEqual(['CERTIFICATE_INVALID']);
    expect(gate.failures[0].detail).toMatch(/^[A-Z_, ]+$/); // codes joined, nothing else
  });

  it('KNOWN LIMIT, pinned: the checker\'s own RACK_MISMATCH detail echoes the replayed opponent tile, so checker output is authoring-only', () => {
    const tampered = cert() as unknown as Record<string, any>;
    tampered.authored.players[opponentId].hand.pop();
    const result = checkCanonicalPositionCertificate(tampered as unknown as CanonicalPositionCertificateV1);
    expect(result.ok).toBe(false);
    const text = result.failures.map((f) => f.detail).join(' ');
    const heldOnly = hiddenInOpponentHand.filter((k) => !hiddenInPile.includes(k));
    // Recorded for the report rather than assumed: whether the checker's own details echo a hidden tile.
    const echoed = heldOnly.filter((k) => reps(k).some((form) => text.includes(form)) || text.includes(k.replace('-', '|')));
    expect(echoed.length).toBeGreaterThan(0);
  });
});
