import { describe, expect, it } from 'vitest';
import fixtures from './__fixtures__/phase21Certificates.json';
import { checkCanonicalPositionCertificate, type CanonicalPositionCertificateV1 } from './canonicalPosition.ts';
import { toPlayerPayload } from './playerPayload.ts';
import { PLAYER_PAYLOAD_SCHEMA, buildPlayerPayloadUnchecked, type PlayerPayloadV1 } from './playerPayload.internal.ts';
import { draftGradedPosition } from './positionReviewGate.ts';
import type { CopyLine, GradedPositionRecord } from './positionReviewGate.internal.ts';

const cert = (id = 's667i12') => structuredClone((fixtures as unknown as CanonicalPositionCertificateV1[]).find((c) => c.positionId === id)!);
const COPY: CopyLine[] = [
  { kind: 'fact', text: 'Playing 0-1 here makes the open ends total 2, so it scores nothing.', claimIds: ['C2#0-1@left'] },
  { kind: 'narrative', text: 'The doorman nods.' },
];
const record = (id = 's667i12'): GradedPositionRecord =>
  draftGradedPosition({ certificate: cert(id), authorId: 'author-a', claims: [{ id: 'C2', subject: '0-1@left' }, { id: 'C14', subject: '0-1@left' }], copy: COPY });

/** Every key that may appear at any depth of a payload. A key outside this set is a leak until proven otherwise. */
const ALLOWED_KEYS = new Set([
  'schema', 'positionId', 'versions', 'record', 'certificate', 'grammar', 'gate', 'view', 'claims', 'copy', 'claimRef', 'id', 'text', 'kind', 'claimRefs',
  // PlayerView
  'viewerId', 'rack', 'board', 'opponentTileCount', 'drawablePileCount', 'lockedTileCount', 'scores', 'toMove', 'handNumber', 'unseenIdentities',
  // the visible board
  'mainLine', 'leftEnd', 'rightEnd', 'leftEndIsDouble', 'rightEndIsDouble', 'hubDoubles', 'tile', 'low', 'high', 'orientation',
  'hubId', 'laneType', 'laneRef', 'branchDepth', 'tileIndex', 'mainlineIndex', 'hubValue', 'leftSideFilled', 'rightSideFilled', 'isCrossed', 'branches', 'tiles', 'openEnd', 'openEndIsDouble',
]);
const FORBIDDEN_KEYS = ['deck', 'boneyard', 'deadTiles', 'hand', 'players', 'authored', 'actions', 'replayed', 'reviewHistory', 'authorId', 'evaluatorClaims', 'leaves', 'unseenAfterFirstPlay'];

function walk(value: unknown, path: string, visit: (key: string, path: string) => void): void {
  if (Array.isArray(value)) value.forEach((entry, i) => walk(entry, `${path}[${i}]`, visit));
  else if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      visit(key, `${path}.${key}`);
      walk(child, `${path}.${key}`, visit);
    }
  }
}

describe('F9: the player payload', () => {
  it('is gated: with the production registry empty, no record can produce one', () => {
    const result = toPlayerPayload(record());
    expect(result.ok).toBe(false);
    expect('payload' in result).toBe(false);
  });

  it('has the declared schema and version identifiers', () => {
    const payload = buildPlayerPayloadUnchecked(record());
    expect(payload.schema).toBe(PLAYER_PAYLOAD_SCHEMA);
    expect(payload.versions).toEqual({ record: 'racehorse.graded-position/v1', certificate: 'racehorse.canonical-position/v1', grammar: 'claims/2', gate: 'gate/2' });
  });

  it('contains only the player view, the graded claims and the mapped copy', () => {
    const payload = buildPlayerPayloadUnchecked(record());
    expect(payload.claims.map((c) => c.claimRef)).toEqual(['C2#0-1@left', 'C14#0-1@left']);
    expect(payload.copy).toEqual([{ kind: 'fact', text: COPY[0].text, claimRefs: ['C2#0-1@left'] }, { kind: 'narrative', text: 'The doorman nods.' }]);
    expect(payload.view.opponentTileCount).toBe(1);
    expect(payload.view.rack).toEqual(['0-1', '0-4']);
  });

  it.each(['s667i12', 's553i6', 's23i6', 's230i6', 's152i3'])('%s: every key at every depth of the serialized payload is on the allow-list', (id) => {
    const claims = [{ id: 'C2' as const, subject: '' }];
    const base = record(id);
    const first = base.evaluatorClaims.find((c) => c.id === 'C2')!;
    claims[0].subject = first.subject;
    const r = { ...base, supportedClaims: claims, copy: [{ kind: 'fact' as const, text: first.text, claimIds: [`C2#${first.subject}`] }] };
    const parsed = JSON.parse(JSON.stringify(buildPlayerPayloadUnchecked(r)));
    const unexpected: string[] = [];
    walk(parsed, '$', (key, path) => {
      if (!ALLOWED_KEYS.has(key) && !/^\d+$/.test(key) && !path.startsWith('$.view.scores.')) unexpected.push(path); // score keys are player ids
      if (FORBIDDEN_KEYS.includes(key)) unexpected.push(`FORBIDDEN ${path}`);
    });
    expect(unexpected, unexpected.join(' | ')).toEqual([]);
  });

  it('is byte-identical however the hidden tiles are arranged, because it never reads them', () => {
    const base = record();
    const reference = JSON.stringify(buildPlayerPayloadUnchecked(base));
    const state = checkCanonicalPositionCertificate(structuredClone(base.certificate)).replayed!;
    const opponent = state.playerIds.find((id) => id !== base.certificate.viewerId)!;
    for (let n = 0; n < 12; n += 1) {
      const scrambled: GradedPositionRecord = structuredClone(base);
      // wreck every hidden structure in the AUTHORING half of the record; the payload must not notice
      const deck = [...scrambled.certificate.deck].reverse().sort(() => (n % 2 ? 1 : -1));
      scrambled.certificate.deck = deck;
      (scrambled.certificate.authored as { boneyard: unknown }).boneyard = [...scrambled.certificate.authored.boneyard].reverse();
      (scrambled.certificate.authored.players[opponent] as { hand: unknown }).hand = [{ low: 6, high: 6 }];
      scrambled.certificate.actions = scrambled.certificate.actions.slice(n % 3);
      expect(JSON.stringify(buildPlayerPayloadUnchecked(scrambled))).toBe(reference);
    }
  });

  it('does not carry the opponent rack, pile or dead-tile identities as located tiles', () => {
    const base = record();
    const state = checkCanonicalPositionCertificate(structuredClone(base.certificate)).replayed!;
    const opponent = state.playerIds.find((id) => id !== base.certificate.viewerId)!;
    const payload = buildPlayerPayloadUnchecked(base) as PlayerPayloadV1;
    const text = JSON.stringify(payload);
    // located-tile structure would need these keys; the earlier walk proves none exist. As a second angle, the
    // serialized size is small and independent of the (much larger) authoring record.
    expect(text.length).toBeLessThan(JSON.stringify(base).length / 3);
    const hiddenCount = state.players[opponent].hand.length + state.boneyard.length;
    expect(payload.view.opponentTileCount + payload.view.drawablePileCount + payload.view.lockedTileCount).toBe(hiddenCount);
    expect(payload.view.unseenIdentities).toHaveLength(hiddenCount);
  });

  it('is a distinct type from the authoring record (a record is not assignable to a payload)', () => {
    const r = record();
    // @ts-expect-error an authoring record has no payload shape
    const asPayload: PlayerPayloadV1 = r;
    expect(asPayload).toBe(r);
  });
});
