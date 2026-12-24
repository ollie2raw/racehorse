import { secureFloat } from '../security/secureRandom';

/**
 * The random source for LIVE deals and pre-game draws. Unpredictable by default (the operating system's CSPRNG). Tests that need a
 * fixed deal install a seeded source here and must restore it; production code never calls the setter.
 */
let source: () => number = secureFloat;

export function dealRandom(): number {
  return source();
}

export function setDealRandomSourceForTests(fn: (() => number) | null): void {
  source = fn ?? secureFloat;
}
