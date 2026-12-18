import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain .mjs script, no type declarations
import { countSleeps, findRegressions } from './checkE2eSleepRatchet.mjs';

describe('countSleeps', () => {
  it('counts real sleeps', () => {
    expect(countSleeps("await page.waitForTimeout(700);\nawait page.waitForTimeout( 50 );")).toBe(2);
  });

  it('ignores sleeps that only appear in comments or strings of explanation', () => {
    const text = [
      '// the old waitForTimeout(700) was removed',
      '/* waitForTimeout(300) used to be here */',
      'await expect(locator).toBeVisible();',
    ].join('\n');
    expect(countSleeps(text)).toBe(0);
  });

  it('is not fooled by // inside a string or template before a real sleep on the same line', () => {
    expect(countSleeps("const u = `${base}//y`; await page.waitForTimeout(5);")).toBe(1);
    expect(countSleeps("await page.goto('http://localhost:5173'); await page.waitForTimeout(5); // why")).toBe(1);
  });

  it('does not match a different method that merely contains the word', () => {
    expect(countSleeps('await helper.myWaitForTimeoutThing(5)')).toBe(0);
  });
});

describe('findRegressions', () => {
  const baseline = { 'e2e/a.spec.ts': 3 };

  it('allows keeping or lowering a file\'s count', () => {
    expect(findRegressions({ 'e2e/a.spec.ts': 3 }, baseline)).toEqual([]);
    expect(findRegressions({ 'e2e/a.spec.ts': 1 }, baseline)).toEqual([]);
  });

  it('fails when an existing file gains a sleep', () => {
    expect(findRegressions({ 'e2e/a.spec.ts': 4 }, baseline)).toEqual([{ file: 'e2e/a.spec.ts', allowed: 3, found: 4 }]);
  });

  it('fails when a new file has any sleep, because a new file starts at zero', () => {
    expect(findRegressions({ 'e2e/new.spec.ts': 1 }, baseline)).toEqual([{ file: 'e2e/new.spec.ts', allowed: 0, found: 1 }]);
  });
});
