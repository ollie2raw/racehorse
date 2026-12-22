import { describe, expect, it } from 'vitest';
import fixtures from './__fixtures__/phase21Certificates.json';
import { checkCanonicalPositionCertificate, stableStringify, type CanonicalPositionCertificateV1 } from './canonicalPosition.ts';
import { buildPlayerPayloadUnchecked } from './playerPayload.internal.ts';
import { toPlayerPayload } from './playerPayload.ts';
import { reviewContentDigest, validateGradedPosition } from './positionReviewGate.ts';
import { validateAndSnapshot, validateGradedPositionCore } from './positionReviewGate.internal.ts';
import { appendReviewEvent, type ReviewEvent } from './reviewHistory.ts';
import { SNAPSHOT_LIMITS, SnapshotRejected, snapshotUntrusted } from './safeSnapshot.ts';
import { depsFor, COPY, draft, approved, cert } from './phase26TestKit.ts';


describe('baseline for this phase: the synthetic approval path works', () => {
  it('an approved record passes the core with the synthetic registry and head', () => {
    const record = approved();
    expect(validateGradedPositionCore(record, depsFor(record))).toEqual({ ok: true, failures: [] });
  });
});

describe('M1: validate and build from ONE snapshot', () => {
  it('the Phase 2.5 accessor attack cannot put post-validation content into the payload', () => {
    const good = approved();
    let reads = 0;
    const evil = { ...good } as Record<string, unknown>;
    Object.defineProperty(evil, 'copy', {
      enumerable: true,
      get() {
        reads += 1;
        return reads === 1 ? good.copy : [{ kind: 'narrative', text: 'SWAPPED AFTER VALIDATION' }];
      },
    });
    const { result, snapshot } = validateAndSnapshot(evil, depsFor(good));
    expect(result.ok).toBe(true);
    expect(reads).toBe(1); // the accessor was read exactly once, during the snapshot
    const payload = buildPlayerPayloadUnchecked(snapshot!);
    expect(JSON.stringify(payload)).not.toContain('SWAPPED AFTER VALIDATION');
    expect(reads).toBe(1); // and never again
    expect(payload.copy).toEqual([{ kind: 'fact', text: COPY[0].text, claimRefs: ['C2#0-1@left'] }, { kind: 'narrative', text: 'The doorman nods.' }]);
  });

  it('mutating the original after the snapshot cannot change the snapshot or the payload', () => {
    const good = approved();
    const { snapshot } = validateAndSnapshot(good, depsFor(good));
    const payload = buildPlayerPayloadUnchecked(snapshot!);
    const before = JSON.stringify(payload);
    (good.copy[0] as { text: string }).text = 'MUTATED';
    good.playerView.rack.push('6-6');
    (good.certificate as { positionId: string }).positionId = 'mutated';
    expect(JSON.stringify(payload)).toBe(before);
    expect(JSON.stringify(snapshot)).not.toContain('MUTATED');
  });

  it('the snapshot and the payload are deeply frozen, so a consumer cannot alter them either', () => {
    const good = approved();
    const { snapshot } = validateAndSnapshot(good, depsFor(good));
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot!.certificate.authored.players)).toBe(true);
    const payload = buildPlayerPayloadUnchecked(snapshot!);
    expect(Object.isFrozen(payload) && Object.isFrozen(payload.view) && Object.isFrozen(payload.copy[0])).toBe(true);
    expect(() => {
      (payload.copy[0] as { text: string }).text = 'x';
    }).toThrow(TypeError);
  });

  it('a rejected record yields no snapshot', () => {
    const bad = { ...approved(), copy: 'nope' };
    expect(validateAndSnapshot(bad, depsFor(bad)).snapshot).toBeNull();
  });

  it('toPlayerPayload takes the production path: a getter record is rejected, never built', () => {
    const evil = { ...approved() } as Record<string, unknown>;
    Object.defineProperty(evil, 'copy', { enumerable: true, get: () => [{ kind: 'narrative', text: 'x' }] });
    expect(toPlayerPayload(evil).ok).toBe(false);
  });

  describe('snapshotUntrusted refuses what is not plain data', () => {
    it.each<[string, () => unknown]>([
      ['a function', () => ({ a: () => 1 })],
      ['a symbol', () => ({ a: Symbol('x') })],
      ['a bigint', () => ({ a: 1n })],
      ['NaN', () => ({ a: NaN })],
      ['Infinity', () => ({ a: [Infinity] })],
      ['a class instance', () => ({ a: new (class Thing { x = 1 })() })],
      ['a Date', () => ({ a: new Date() })],
      ['a Map', () => ({ a: new Map() })],
      ['an undefined array entry', () => ({ a: [undefined] })],
      ['a sparse array', () => ({ a: new Array(3) })],
      ['a cycle', () => { const o: Record<string, unknown> = {}; o.self = o; return o; }],
      ['an indirect cycle', () => { const a: Record<string, unknown> = {}; const b = { a }; a.b = b; return a; }],
      ['a throwing getter', () => Object.defineProperty({}, 'x', { enumerable: true, get() { throw new Error('boom'); } })],
      ['a throwing proxy (get)', () => new Proxy({ x: 1 }, { get() { throw new Error('boom'); } })],
      ['a throwing proxy (ownKeys)', () => new Proxy({}, { ownKeys() { throw new Error('boom'); } })],
      ['a throwing proxy (getPrototypeOf)', () => new Proxy({}, { getPrototypeOf() { throw new Error('boom'); } })],
      ['a revoked proxy', () => { const { proxy, revoke } = Proxy.revocable({}, {}); revoke(); return proxy; }],
      ['a throwing array length', () => new Proxy([], { get(_t, key) { if (key === 'length') throw new Error('boom'); return undefined; } })],
    ])('%s', (_label, make) => {
      expect(() => snapshotUntrusted(make())).toThrow(SnapshotRejected);
    });

    it('accepts shared (non-cyclic) references and copies them, so the copy is a tree', () => {
      const tile = { low: 1, high: 2 };
      const copy = snapshotUntrusted<{ a: unknown; b: unknown }>({ a: tile, b: tile });
      expect(copy.a).toEqual(tile);
      expect(copy.a).not.toBe(tile);
    });

    it('reads each property of a hostile object once', () => {
      let reads = 0;
      const o = Object.defineProperty({}, 'x', { enumerable: true, get: () => (reads += 1) });
      expect(snapshotUntrusted<{ x: number }>(o).x).toBe(1);
      expect(reads).toBe(1);
    });

    it('keeps an own "__proto__" key as data instead of changing a prototype', () => {
      const snap = snapshotUntrusted<Record<string, unknown>>(JSON.parse('{"__proto__": {"polluted": true}}'));
      expect(Object.getPrototypeOf(snap)).toBe(Object.prototype);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(Object.keys(snap)).toEqual(['__proto__']);
    });
  });
});

describe('L1/L2: malformed input is a structured rejection, never an exception and never INTERNAL_ERROR', () => {
  const nest = (depth: number) => {
    const root: Record<string, unknown> = {};
    let cursor = root;
    for (let i = 0; i < depth; i += 1) {
      const next: Record<string, unknown> = {};
      cursor.a = next;
      cursor = next;
    }
    return root;
  };
  const withDeep = (place: 'claims' | 'authored' | 'copy' | 'history' | 'view', depth: number) => {
    const record = approved() as unknown as Record<string, any>;
    const deep = nest(depth);
    if (place === 'claims') record.evaluatorClaims = [{ id: 'C2', subject: 'x', text: 'y', deep }];
    else if (place === 'authored') record.certificate.authored.players.A.deep = deep;
    else if (place === 'copy') record.copy = [{ kind: 'narrative', text: 'x', deep }];
    else if (place === 'history') record.reviewHistory = [{ type: 'review', deep }];
    else record.playerView.deep = deep;
    return record;
  };

  it.each([1_000, 10_000, 100_000])('nesting depth %i is rejected as RECORD_MALFORMED in every place', (depth) => {
    for (const place of ['claims', 'authored', 'copy', 'history', 'view'] as const) {
      const record = withDeep(place, depth);
      const result = validateGradedPositionCore(record, depsFor(record));
      expect(result.ok).toBe(false);
      expect(result.failures.map((f) => f.code)).toEqual(['RECORD_MALFORMED']);
      expect(result.internalError).toBeUndefined();
      expect(() => validateGradedPosition(record)).not.toThrow();
    }
  });

  it('the checker rejects a deep certificate without overflowing the stack', () => {
    const c = cert() as unknown as Record<string, any>;
    c.authored.players.A.deep = nest(100_000);
    const result = checkCanonicalPositionCertificate(c as unknown as CanonicalPositionCertificateV1);
    expect(result.ok).toBe(false);
    expect(result.failures.map((f) => f.code)).toEqual(['MALFORMED_CERTIFICATE']);
  });

  it('stableStringify throws a typed RangeError on absurd depth instead of overflowing', () => {
    expect(() => stableStringify(nest(100_000))).toThrow(RangeError);
    expect(stableStringify(nest(50))).toContain('"a"');
  });

  describe('the depth boundary', () => {
    const chain = (levels: number) => {
      let value: unknown = 1;
      for (let i = 0; i < levels; i += 1) value = { v: value };
      return value;
    };
    it(`accepts ${SNAPSHOT_LIMITS.maxDepth - 1} levels and rejects ${SNAPSHOT_LIMITS.maxDepth + 1}`, () => {
      expect(() => snapshotUntrusted(chain(SNAPSHOT_LIMITS.maxDepth - 1))).not.toThrow();
      expect(() => snapshotUntrusted(chain(SNAPSHOT_LIMITS.maxDepth + 1))).toThrow(SnapshotRejected);
    });
    it('the deepest real record (hub branches) is far inside the limit', () => {
      const deepest = (id: string) => {
        let max = 0;
        const walk = (value: unknown, depth: number) => {
          max = Math.max(max, depth);
          if (value && typeof value === 'object') for (const child of Object.values(value)) walk(child, depth + 1);
        };
        walk(draft({ id }), 0);
        return max;
      };
      const worst = Math.max(...(fixtures as unknown as CanonicalPositionCertificateV1[]).map((c) => deepest(c.positionId)));
      expect(worst).toBeLessThan(SNAPSHOT_LIMITS.maxDepth / 2);
    });
  });

  describe('size bounds', () => {
    it('an array over the limit is rejected; one at the limit is accepted', () => {
      expect(() => snapshotUntrusted(new Array(SNAPSHOT_LIMITS.maxArrayLength).fill(1))).not.toThrow();
      expect(() => snapshotUntrusted(new Array(SNAPSHOT_LIMITS.maxArrayLength + 1).fill(1))).toThrow(SnapshotRejected);
    });
    it('a huge copy array is a rejection, quickly', () => {
      const record = { ...approved(), copy: Array.from({ length: 1_000_000 }, () => ({ kind: 'narrative', text: 'x' })) };
      const started = Date.now();
      const result = validateGradedPositionCore(record, depsFor(record));
      expect(result.failures.map((f) => f.code)).toEqual(['RECORD_MALFORMED']);
      expect(Date.now() - started).toBeLessThan(2_000);
    });
    it('an over-long string is rejected; one at the limit is accepted', () => {
      expect(() => snapshotUntrusted({ s: 'a'.repeat(SNAPSHOT_LIMITS.maxStringLength) })).not.toThrow();
      expect(() => snapshotUntrusted({ s: 'a'.repeat(SNAPSHOT_LIMITS.maxStringLength + 1) })).toThrow(SnapshotRejected);
    });
    it('too much text in total is rejected', () => {
      const chunk = 'a'.repeat(SNAPSHOT_LIMITS.maxStringLength);
      expect(() => snapshotUntrusted(Array.from({ length: 150 }, () => chunk))).toThrow(SnapshotRejected);
    });
    it('too many keys are rejected', () => {
      const wide = Object.fromEntries(Array.from({ length: SNAPSHOT_LIMITS.maxKeysPerObject + 1 }, (_, i) => [`k${i}`, i]));
      expect(() => snapshotUntrusted(wide)).toThrow(SnapshotRejected);
    });
    it('a review history at the documented maximum is legitimate and passes the bound (see phase28Hardening.test.ts for the boundary)', () => {
      let history: ReviewEvent[] = [];
      const record = draft();
      for (let i = 0; i < 1_000; i += 1) {
        history = appendReviewEvent(history, { type: 'review', eventId: `bulk-${String(i).padStart(6, '0')}`, reviewerId: 'reviewer-b', recordedAt: '2026-11-02T12:00:00Z', contentDigest: reviewContentDigest(record), outcome: 'changes_requested', independentOfAuthor: true });
      }
      expect(() => snapshotUntrusted({ ...record, reviewHistory: history })).not.toThrow();
    });
  });

  describe('hostile objects handed to the gate', () => {
    const attempts: Array<[string, () => unknown]> = [
      ['a throwing getter on a top-level field', () => Object.defineProperty({ ...approved() }, 'copy', { enumerable: true, get() { throw new Error('boom'); } })],
      ['a throwing proxy', () => new Proxy({}, { get() { throw new Error('boom'); }, ownKeys() { throw new Error('boom2'); } })],
      ['a revoked proxy', () => { const { proxy, revoke } = Proxy.revocable({}, {}); revoke(); return proxy; }],
      ['a cyclic record', () => { const r = approved() as unknown as Record<string, unknown>; r.self = r; return r; }],
      ['a cyclic certificate', () => { const r = approved() as unknown as Record<string, any>; r.certificate.authored.self = r.certificate; return r; }],
      ['null', () => null],
      ['a primitive', () => 42],
      ['an array', () => []],
      ['malformed nested claims', () => ({ ...approved(), evaluatorClaims: [null, 3, { id: 1 }] })],
      ['a malformed authored record', () => { const r = approved() as unknown as Record<string, any>; r.certificate.authored = { players: 5 }; return r; }],
    ];
    it.each(attempts)('%s: a structured rejection, no exception, no approval', (_label, make) => {
      const input = make();
      let result;
      expect(() => {
        result = validateGradedPosition(input);
      }).not.toThrow();
      expect(result!.ok).toBe(false);
      expect(result!.internalError).toBeUndefined();
      const viaCore = validateGradedPositionCore(input, depsFor(input));
      expect(viaCore.ok).toBe(false);
      expect(viaCore.internalError).toBeUndefined();
    });
  });

  it('a genuine bug inside the gate is still INTERNAL_ERROR, with the original error attached', () => {
    const record = approved();
    const bug = new Error('simulated gate bug');
    const result = validateGradedPositionCore(record, depsFor(record, { evaluate: () => { throw bug; } }));
    expect(result.failures.map((f) => f.code)).toEqual(['INTERNAL_ERROR']);
    expect(result.internalError).toBe(bug);
  });
});
