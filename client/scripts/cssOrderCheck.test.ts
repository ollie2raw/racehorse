import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script with no type declarations
import { findCssOrderProblems, topLevelRules } from './cssOrderCheck.mjs';

const f = (name: string, text: string) => ({ name, text });

describe('topLevelRules', () => {
  it('reads selector and first property, skipping at-rules and comments', () => {
    const rules = topLevelRules('/* x */ @font-face{font-family:A} .a .b > .c , .d{color:red;top:0} @media (x){.z{a:b}} :root{--x:1}');
    expect(rules).toEqual([{ sel: '.a .b>.c', prop: 'color' }, { sel: ':root', prop: '--x' }]);
  });
});

describe('findCssOrderProblems', () => {
  const a = f('a.css', '.a{color:red}');
  const b = f('b.css', '.b{margin:0}');
  const c = f('c.css', '.c{top:0}');

  it('passes when the built CSS keeps the evaluation order', () => {
    expect(findCssOrderProblems([a, b, c], '.a{color:red}.b{margin:0}.c{top:0}').problems).toEqual([]);
  });

  it('fails when two files swap places, naming the file that came too early or late', () => {
    const r = findCssOrderProblems([a, b, c], '.b{margin:0}.a{color:red}.c{top:0}');
    expect(r.problems.map((p: { file: string }) => p.file)).toEqual(['b.css']);
  });

  it('is not fooled by a selector that also appears earlier (greedy, monotonic matching)', () => {
    const r = findCssOrderProblems([a, b], '.b{margin:0}.a{color:red}.b{margin:0}');
    expect(r.problems).toEqual([]);
  });

  it('fails when it recognises too few anchors to mean anything', () => {
    const r = findCssOrderProblems([a, b, c], '.zzz{color:red}');
    expect(r.problems.map((p: { file: string }) => p.file)).toEqual(['(check is blind)']);
  });
});
