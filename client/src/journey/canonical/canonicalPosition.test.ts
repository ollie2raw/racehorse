import { describe, expect, it } from 'vitest';
import { canonicalizeDailyFritzAuthorityStateV2, getDailyFritzAuthorityStateDigest, tileKey, type Tile } from '@racehorse/game-core';
import fixtures from './__fixtures__/phase21Certificates.json';
import {
  certificateFailureCodes,
  checkCanonicalPositionCertificate,
  deriveTurnPhase,
  type CanonicalPositionCertificateV1,
  type CertificateFailureCode,
} from './canonicalPosition.ts';

const certs = fixtures as unknown as CanonicalPositionCertificateV1[];
const byId = (id: string): CanonicalPositionCertificateV1 => structuredClone(certs.find((c) => c.positionId === id)!);
// a mutable view of a cloned certificate
type M = any;

/** The mutated certificate must be rejected FOR `code`, and must not trip any of the `absent` codes. */
function expectRejectedFor(cert: CanonicalPositionCertificateV1, code: CertificateFailureCode, absent: CertificateFailureCode[] = []): void {
  const result = checkCanonicalPositionCertificate(cert);
  const codes = certificateFailureCodes(result);
  expect(result.ok, `expected rejection for ${code}`).toBe(false);
  expect(codes, `codes were ${codes.join(',')}`).toContain(code);
  for (const other of absent) expect(codes, `${other} must not fire for a ${code} mutation`).not.toContain(other);
}

describe('CanonicalPosition v1 certificates: the seven Phase 2.0/2.1 fixtures', () => {
  it.each(certs.map((c) => c.positionId))('%s certifies and reproduces its authored state', (id) => {
    const result = checkCanonicalPositionCertificate(byId(id));
    expect(result.failures).toEqual([]);
    expect(result.ok).toBe(true);
    expect(canonicalizeDailyFritzAuthorityStateV2(result.replayed!)).toBe(canonicalizeDailyFritzAuthorityStateV2(byId(id).authored));
  });

  it('s667i12: the viewer holds 0-4 and 0-1 and the opponent holds exactly one tile', () => {
    const cert = byId('s667i12');
    const result = checkCanonicalPositionCertificate(cert);
    const rack = result.replayed!.players[cert.viewerId].hand.map(tileKey).sort();
    expect(rack).toEqual(['0|1', '0|4']);
    const opponent = cert.playerIds.find((id) => id !== cert.viewerId)!;
    expect(result.replayed!.players[opponent].hand).toHaveLength(1);
  });

  it('derives public history from the replay: own draws show identity, opponent draws only a count', () => {
    for (const cert of certs) {
      const result = checkCanonicalPositionCertificate(cert);
      for (const event of result.publicHistory!) {
        if (event.kind === 'draw' && event.actor !== cert.viewerId) expect(event.tile).toBeUndefined();
      }
      expect(result.publicHistory!.filter((e) => e.kind === 'play')).toHaveLength(cert.actions.filter((a) => a.kind === 'play').length);
    }
  });
});

describe('CanonicalPosition v1 adversarial mutations (each corrupted independently, rejected for the right reason)', () => {
  it('branch tile', () => {
    const cert = byId('s23i6') as M;
    const arm = cert.authored.board.hubDoubles[0].branches[0];
    expect(arm.tiles).toHaveLength(2);
    arm.tiles[0].tile = { low: arm.tiles[0].tile.low === 0 ? 1 : 0, high: arm.tiles[0].tile.high };
    expectRejectedFor(cert, 'BRANCH_MISMATCH', ['CONFIG_MISMATCH', 'ACTION_ILLEGAL', 'DECK_INVALID', 'SCORE_MISMATCH']);
  });

  it('branch open end', () => {
    const cert = byId('s23i6') as M;
    const arm = cert.authored.board.hubDoubles[0].branches[0];
    arm.openEnd = (arm.openEnd + 1) % 7;
    expectRejectedFor(cert, 'BRANCH_OPEN_END_MISMATCH', ['CONFIG_MISMATCH', 'ACTION_ILLEGAL', 'RACK_MISMATCH', 'SCORE_MISMATCH']);
  });

  it('branch open end flagged double when the last tile is not', () => {
    const cert = byId('s23i6') as M;
    const arm = cert.authored.board.hubDoubles[0].branches[0];
    arm.openEndIsDouble = !arm.openEndIsDouble;
    expectRejectedFor(cert, 'BRANCH_OPEN_END_MISMATCH', ['CONFIG_MISMATCH', 'ACTION_ILLEGAL']);
  });

  it('main-line tile order (accounting stays intact)', () => {
    const cert = byId('s667i12') as M;
    const line = cert.authored.board.mainLine;
    [line[3], line[4]] = [line[4], line[3]];
    expectRejectedFor(cert, 'MAIN_LINE_MISMATCH', ['DUPLICATE_PHYSICAL_TILE', 'TILE_ACCOUNTING', 'RACK_MISMATCH', 'CONFIG_MISMATCH']);
  });

  it('player rack (swapped with a drawable boneyard tile, so accounting stays intact)', () => {
    const cert = byId('s667i12') as M;
    const viewer = cert.viewerId;
    const rack: Tile[] = cert.authored.players[viewer].hand;
    const swap = cert.authored.boneyard[0];
    cert.authored.boneyard[0] = rack[0];
    rack[0] = swap;
    expectRejectedFor(cert, 'RACK_MISMATCH', ['DUPLICATE_PHYSICAL_TILE', 'TILE_ACCOUNTING', 'DEAD_SUFFIX_MISMATCH', 'CONFIG_MISMATCH']);
  });

  it('duplicate physical tile (a rack tile also on the main line)', () => {
    const cert = byId('s667i12') as M;
    cert.authored.players[cert.viewerId].hand[0] = { ...cert.authored.board.mainLine[0].tile };
    expectRejectedFor(cert, 'DUPLICATE_PHYSICAL_TILE', ['CONFIG_MISMATCH', 'ACTION_ILLEGAL', 'DECK_INVALID']);
  });

  it('duplicate physical tile (a rack tile also on a branch arm)', () => {
    const cert = byId('s23i6') as M;
    const branchTile = cert.authored.board.hubDoubles[0].branches[0].tiles[0].tile;
    cert.authored.players[cert.viewerId].hand[0] = { ...branchTile };
    expectRejectedFor(cert, 'DUPLICATE_PHYSICAL_TILE', ['CONFIG_MISMATCH', 'ACTION_ILLEGAL']);
  });

  describe('configuration fields the canonical string and the 32-bit digest cannot see', () => {
    it.each([
      ['scoringMultiple', 10],
      ['blockedHandRule', 'noScore'],
      ['endHandBonus', 'none'],
    ])('authored %s is not what was certified', (field, value) => {
      const cert = byId('s667i12') as M;
      const before = cert.authored;
      const baselineString = canonicalizeDailyFritzAuthorityStateV2(before);
      const baselineDigest = getDailyFritzAuthorityStateDigest(before);
      cert.authored.config[field] = value;
      // the proof that the old checks were blind: neither the string nor the digest moved
      expect(canonicalizeDailyFritzAuthorityStateV2(cert.authored)).toBe(baselineString);
      expect(getDailyFritzAuthorityStateDigest(cert.authored)).toBe(baselineDigest);
      expectRejectedFor(cert, 'CONFIG_MISMATCH', ['STATE_STRING_MISMATCH', 'ACTION_ILLEGAL', 'RACK_MISMATCH']);
    });

    it('a non-canonical config applied consistently to certificate and authored state is still refused', () => {
      const cert = byId('s667i12') as M;
      cert.config.scoringMultiple = 10;
      cert.authored.config.scoringMultiple = 10;
      expectRejectedFor(cert, 'CONFIG_NOT_CANONICAL');
    });

    it('maxPips', () => {
      const cert = byId('s667i12') as M;
      cert.config.maxPips = 9;
      cert.authored.config.maxPips = 9;
      expectRejectedFor(cert, 'CONFIG_NOT_CANONICAL');
    });
  });

  it('hand starter (the string cannot see handStarters)', () => {
    const cert = byId('s667i12') as M;
    const other = cert.playerIds.find((id: string) => id !== cert.starterId);
    const baseline = canonicalizeDailyFritzAuthorityStateV2(cert.authored);
    cert.authored.handStarters = [other];
    expect(canonicalizeDailyFritzAuthorityStateV2(cert.authored)).toBe(baseline);
    expectRejectedFor(cert, 'HAND_STARTER_MISMATCH', ['STATE_STRING_MISMATCH', 'CONFIG_MISMATCH']);
  });

  it('certified starter differs from the one the deal used', () => {
    const cert = byId('s667i12') as M;
    cert.starterId = cert.playerIds.find((id: string) => id !== cert.starterId);
    expectRejectedFor(cert, 'HAND_STARTER_MISMATCH');
  });

  it('player ID', () => {
    const cert = byId('s667i12') as M;
    cert.authored.playerIds = ['A', 'Z'];
    expectRejectedFor(cert, 'PLAYER_IDS_MISMATCH', ['CONFIG_MISMATCH']);
  });

  it('viewer is not one of the players', () => {
    const cert = byId('s667i12') as M;
    cert.viewerId = 'nobody';
    expectRejectedFor(cert, 'PLAYER_IDS_MISMATCH');
  });

  it('boneyard order (two drawable tiles swapped, dead tail untouched)', () => {
    const cert = byId('s667i12') as M;
    const yard = cert.authored.boneyard;
    [yard[0], yard[1]] = [yard[1], yard[0]];
    expectRejectedFor(cert, 'BONEYARD_ORDER_MISMATCH', ['DUPLICATE_PHYSICAL_TILE', 'TILE_ACCOUNTING', 'DEAD_SUFFIX_MISMATCH', 'RACK_MISMATCH']);
  });

  it('dead-tile suffix: dead tiles are not the tail of the boneyard', () => {
    const cert = byId('s667i12') as M;
    cert.authored.deadTiles = [cert.authored.boneyard[0], cert.authored.boneyard[1]];
    expectRejectedFor(cert, 'DEAD_SUFFIX_MISMATCH', ['CONFIG_MISMATCH', 'RACK_MISMATCH']);
  });

  it('dead-tile order (the string sorts dead tiles, so it cannot see this)', () => {
    const cert = byId('s667i12') as M;
    const baseline = canonicalizeDailyFritzAuthorityStateV2(cert.authored);
    cert.authored.deadTiles = [cert.authored.deadTiles[1], cert.authored.deadTiles[0]];
    expect(canonicalizeDailyFritzAuthorityStateV2(cert.authored)).toBe(baseline);
    expectRejectedFor(cert, 'DEAD_SUFFIX_MISMATCH', ['STATE_STRING_MISMATCH']);
  });

  it('score', () => {
    const cert = byId('s667i12') as M;
    cert.authored.players[cert.viewerId].score += 1;
    expectRejectedFor(cert, 'SCORE_MISMATCH', ['RACK_MISMATCH', 'MAIN_LINE_MISMATCH', 'CONFIG_MISMATCH']);
  });

  it('turn phase: claiming a fresh turn when the player holds an extra turn (and the reverse)', () => {
    const mid = byId('s152i3');
    expect(mid.claimedTurnPhase).toBe('mid_turn');
    mid.claimedTurnPhase = 'turn_start';
    expectRejectedFor(mid, 'TURN_PHASE_MISMATCH', ['RACK_MISMATCH', 'SCORE_MISMATCH']);
    const fresh = byId('s667i12');
    expect(fresh.claimedTurnPhase).toBe('turn_start');
    fresh.claimedTurnPhase = 'mid_turn';
    expectRejectedFor(fresh, 'TURN_PHASE_MISMATCH');
  });

  describe('action history', () => {
    it('an illegal play', () => {
      const cert = byId('s667i12') as M;
      const index = cert.actions.findIndex((a: M) => a.kind === 'play');
      cert.actions[index].position = 'branch-9-9';
      expectRejectedFor(cert, 'ACTION_ILLEGAL', ['CONFIG_MISMATCH', 'DECK_INVALID']);
    });

    it('a play by the wrong player', () => {
      const cert = byId('s667i12') as M;
      cert.actions[2].actor = cert.actions[2].actor === 'A' ? 'B' : 'A';
      expectRejectedFor(cert, 'ACTION_WRONG_ACTOR', ['CONFIG_MISMATCH']);
    });

    it('a missing final action leaves a different position', () => {
      const cert = byId('s667i12') as M;
      cert.actions.pop();
      const codes = certificateFailureCodes(checkCanonicalPositionCertificate(cert));
      expect(codes).toContain('SEQUENCE_MISMATCH');
      expect(codes).not.toContain('CONFIG_MISMATCH');
    });

    it('an extra legal draw/pass-free tail does not match', () => {
      const cert = byId('s118i3') as M;
      cert.actions.shift(); // the opener disappears, so every later actor/legality is wrong
      const codes = certificateFailureCodes(checkCanonicalPositionCertificate(cert));
      expect(codes.some((c) => c === 'ACTION_WRONG_ACTOR' || c === 'ACTION_ILLEGAL')).toBe(true);
    });

    it('authored public history is never accepted', () => {
      const cert = byId('s667i12') as M;
      cert.publicHistory = [{ kind: 'draw', actor: 'A', count: 0 }];
      expectRejectedFor(cert, 'AUTHORED_PUBLIC_HISTORY_REJECTED');
    });
  });

  describe('termination state', () => {
    it('hand marked over', () => {
      const cert = byId('s667i12') as M;
      cert.authored.handOver = true;
      expectRejectedFor(cert, 'TERMINATION_MISMATCH', ['RACK_MISMATCH', 'CONFIG_MISMATCH']);
    });
    it('game marked over with a winner', () => {
      const cert = byId('s667i12') as M;
      cert.authored.gameOver = true;
      cert.authored.winnerId = cert.viewerId;
      expectRejectedFor(cert, 'TERMINATION_MISMATCH');
    });
    it('consecutive passes', () => {
      const cert = byId('s667i12') as M;
      cert.authored.consecutivePasses = 1;
      expectRejectedFor(cert, 'TERMINATION_MISMATCH', ['RACK_MISMATCH']);
    });
  });

  describe('scope', () => {
    it('later hands are out of scope', () => {
      const cert = byId('s667i12') as M;
      cert.authored.handNumber = 2;
      expectRejectedFor(cert, 'SCOPE_NOT_HAND_ONE');
    });
    it('opening-hand positions are out of scope', () => {
      const cert = byId('s667i12') as M;
      cert.actions = [];
      cert.authored.board = null;
      cert.authored.handOpen = false;
      expectRejectedFor(cert, 'SCOPE_OPENING_HAND');
    });
  });
});

describe('deriveTurnPhase', () => {
  const play = (actor: string, scored: number, wasDouble: boolean) => ({ actor, kind: 'play' as const, scored, wasDouble });
  const draw = (actor: string) => ({ actor, kind: 'draw' as const, scored: 0, wasDouble: false });

  it('no play yet: a fresh turn', () => expect(deriveTurnPhase([], 'A')).toBe('turn_start'));
  it('a scoring play by the player to move: mid-turn', () => expect(deriveTurnPhase([play('A', 3, false)], 'A')).toBe('mid_turn'));
  it('a double by the player to move: mid-turn', () => expect(deriveTurnPhase([play('A', 0, true)], 'A')).toBe('mid_turn'));
  it('an ordinary play by the other player: a fresh turn', () => expect(deriveTurnPhase([play('A', 0, false)], 'B')).toBe('turn_start'));
  it('the same player made the previous ACTION, but it did not earn an extra turn: fresh (the old rule got this wrong)', () => {
    expect(deriveTurnPhase([play('A', 0, false), draw('B'), draw('B')], 'B')).toBe('turn_start');
  });
  it('an opponent action after the extra-turn play means that turn is over', () => {
    expect(deriveTurnPhase([play('A', 5, false), draw('B')], 'A')).toBe('turn_start');
  });
  it('the same player forced-drawing after an extra-turn play is still mid-turn', () => {
    expect(deriveTurnPhase([play('A', 0, true), draw('A')], 'A')).toBe('mid_turn');
  });
});

describe('F10: certificate input validation (each rejected with its own code)', () => {
  const only = (cert: CanonicalPositionCertificateV1, code: CertificateFailureCode) => {
    const result = checkCanonicalPositionCertificate(cert);
    expect(result.ok).toBe(false);
    expect(certificateFailureCodes(result)).toContain(code);
    return result;
  };

  it.each([
    ['halves swapped', (c: M) => { const d = c.deck[0]; c.deck[0] = { low: d.high, high: d.low }; }],
    ['pip above six', (c: M) => { c.deck[0] = { low: 0, high: 7 }; }],
    ['negative pip', (c: M) => { c.deck[0] = { low: -1, high: 2 }; }],
    ['fractional pip', (c: M) => { c.deck[0] = { low: 1.5, high: 2 }; }],
    ['string pip', (c: M) => { c.deck[0] = { low: '1', high: 2 }; }],
  ])('a deck tile with %s is TILE_NOT_CANONICAL', (_l, mutate) => {
    const cert = byId('s667i12') as M;
    mutate(cert);
    only(cert, 'TILE_NOT_CANONICAL');
  });

  it('an authored rack tile with swapped halves is TILE_NOT_CANONICAL', () => {
    const cert = byId('s667i12') as M;
    const rack = cert.authored.players[cert.viewerId].hand;
    rack[0] = { low: rack[0].high, high: rack[0].low };
    only(cert, 'TILE_NOT_CANONICAL');
  });

  it.each([
    ['zero', 0], ['negative', -5], ['fractional', 60.5], ['string', '60'],
  ])('winningScore %s is CONFIG_VALUE_INVALID', (_l, value) => {
    const cert = byId('s667i12') as M;
    cert.config.winningScore = value;
    cert.authored.config.winningScore = value;
    only(cert, 'CONFIG_VALUE_INVALID');
  });

  it.each([['NaN', NaN], ['Infinity', Infinity]])('winningScore %s is rejected before the checker reads it (the snapshot accepts only finite numbers)', (_l, value) => {
    const cert = byId('s667i12') as M;
    cert.config.winningScore = value;
    cert.authored.config.winningScore = value;
    const result = checkCanonicalPositionCertificate(cert);
    expect(result.ok).toBe(false);
    expect(result.failures.map((f) => f.code)).toEqual(['MALFORMED_CERTIFICATE']);
    expect(result.failures[0].detail).toContain('not finite');
  });

  it('policyProfile is pinned to absent: any value is CONFIG_NOT_CANONICAL', () => {
    for (const value of ['x', 'standard', 0, false]) {
      const cert = byId('s667i12') as M;
      cert.config.policyProfile = value;
      cert.authored.config.policyProfile = value;
      only(cert, 'CONFIG_NOT_CANONICAL');
    }
  });

  it('an unsupported config key is UNKNOWN_FIELD', () => {
    const cert = byId('s667i12') as M;
    cert.config.houseRule = true;
    cert.authored.config.houseRule = true;
    only(cert, 'UNKNOWN_FIELD');
  });

  it.each([
    ['empty', ''], ['non-string', 42], ['space inside', 'a b'], ['slash', 'a/b'], ['leading dash', '-x'], ['too long', 'x'.repeat(65)], ['zero-width', 'a\u200bb'],
  ])('a %s position id is POSITION_ID_INVALID', (_l, value) => {
    const cert = byId('s667i12') as M;
    cert.positionId = value;
    only(cert, 'POSITION_ID_INVALID');
  });

  it.each([
    ['authored', (c: M) => { c.authored.extra = 1; }],
    ['a player', (c: M) => { c.authored.players[c.viewerId].secret = 1; }],
    ['the board', (c: M) => { c.authored.board.extra = 1; }],
    ['a placed tile', (c: M) => { c.authored.board.mainLine[0].extra = 1; }],
    ['a tile', (c: M) => { c.authored.boneyard[0].extra = 1; }],
    ['an action', (c: M) => { c.actions[0].extra = 1; }],
    ['a draw action carrying a tile', (c: M) => { c.actions.push({ actor: 'A', kind: 'draw', tile: { low: 0, high: 0 } }); }],
  ])('an unsupported field on %s is UNKNOWN_FIELD', (_l, mutate) => {
    const cert = byId('s667i12') as M;
    mutate(cert);
    only(cert, 'UNKNOWN_FIELD');
  });

  it('an unsupported field on a hub or branch arm is UNKNOWN_FIELD', () => {
    const hub = byId('s23i6') as M;
    hub.authored.board.hubDoubles[0].extra = 1;
    only(hub, 'UNKNOWN_FIELD');
    const arm = byId('s23i6') as M;
    arm.authored.board.hubDoubles[0].branches[0].extra = 1;
    only(arm, 'UNKNOWN_FIELD');
  });

  it('the viewer must be the player to move', () => {
    const cert = byId('s667i12') as M;
    cert.viewerId = cert.playerIds.find((id: string) => id !== cert.viewerId);
    const result = only(cert, 'VIEWER_NOT_TO_MOVE');
    expect(certificateFailureCodes(result)).not.toContain('PLAYER_IDS_MISMATCH');
  });

  it.each([
    ['missing', (c: M) => { delete c.schema; }],
    ['wrong', (c: M) => { c.schema = 'racehorse.canonical-position/v2'; }],
    ['not a string', (c: M) => { c.schema = 1; }],
  ])('the schema identifier is required: %s is SCHEMA_UNSUPPORTED', (_l, mutate) => {
    const cert = byId('s667i12') as M;
    mutate(cert);
    only(cert, 'SCHEMA_UNSUPPORTED');
  });

  it('an unsupported claimedTurnPhase is rejected', () => {
    const cert = byId('s667i12') as M;
    cert.claimedTurnPhase = 'sometime';
    only(cert, 'MALFORMED_CERTIFICATE');
  });

  it('every fixture still certifies under the stricter rules', () => {
    for (const cert of certs) expect(checkCanonicalPositionCertificate(structuredClone(cert)).failures).toEqual([]);
  });
});
