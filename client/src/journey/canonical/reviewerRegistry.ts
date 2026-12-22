import { identitySkeleton, parseCanonicalId } from './reviewerIdentity.ts';

/**
 * THE PRODUCTION REVIEWER REGISTRY. It is empty, private to this module and frozen.
 *
 * Nobody can nominate a reviewer by passing a registry to the validation API: `validateGradedPosition` takes no
 * registry argument and reads only `isRegisteredReviewer`, which closes over the constant below. The only code path
 * that accepts a different registry is `positionReviewGate.internal.ts`, which exists for tests and is watched by an
 * import-scan test (see `positionReviewGate.test.ts`: "only the public gate imports the internal gate"). That test is a
 * tripwire over static import strings, not a security boundary: a dynamic `import()` or a differently spelled path would
 * pass it, and any code in the same bundle could import the internal module.
 *
 * HOW A REVIEWER WILL BE REGISTERED (not done in this phase): the founder identifies an independent human domain
 * reviewer, assigns a stable canonical id (see `reviewerIdentity.ts`), and adds one entry below in a normal reviewed
 * change: `{ id, displayName, registeredBy, registeredAt }`. Entries are validated when this module loads (canonical
 * format, unique, no confusable pair), so a malformed registration fails every import rather than being half-honoured.
 * Reviewer approvals themselves are separate: they are append-only events in a position's review history
 * (`reviewHistory.ts`), and an event by an id that is not registered here never counts.
 */
interface RegisteredReviewer {
  readonly id: string;
  readonly displayName: string;
  readonly registeredBy: string;
  readonly registeredAt: string;
}

const REGISTERED_REVIEWERS: readonly RegisteredReviewer[] = Object.freeze([] as RegisteredReviewer[]);

(function assertRegistryWellFormed(): void {
  const seen: string[] = [];
  for (const entry of REGISTERED_REVIEWERS) {
    if (!parseCanonicalId(entry.id).ok) throw new Error(`reviewer registry: "${entry.id}" is not a canonical id`);
    for (const earlier of seen) {
      if (earlier === entry.id || identitySkeleton(earlier) === identitySkeleton(entry.id)) throw new Error(`reviewer registry: "${entry.id}" duplicates or is confusable with "${earlier}"`);
    }
    seen.push(entry.id);
  }
})();

export function isRegisteredReviewer(id: string): boolean {
  return REGISTERED_REVIEWERS.some((entry) => entry.id === id);
}

export const registeredReviewerCount = (): number => REGISTERED_REVIEWERS.length;
