import { describe, expect, it } from 'vitest';
// @ts-expect-error — build script module, not part of the app's TS program.
import { WIDE_TEXT_EM, WIDE_TEXT_MARKER, widenLetterSpacing, wideTextEnabled, wideTextPlugin } from './wideText.mjs';

const widened = (value: string) => `--rh-ls: ${value}; letter-spacing: calc(var(--rh-ls) + ${WIDE_TEXT_EM})`;

describe('wide-text fit check', () => {
  it('is on only when asked for, and never in CI', () => {
    expect(wideTextEnabled({})).toBe(false);
    expect(wideTextEnabled({ RH_WIDE_TEXT: '0' })).toBe(false);
    expect(wideTextEnabled({ RH_WIDE_TEXT: '1' })).toBe(true);
    expect(wideTextEnabled({ RH_WIDE_TEXT: '1', CI: 'true' })).toBe(false);
    expect(wideTextEnabled({ RH_WIDE_TEXT: '1', VERCEL: '1' })).toBe(false);
  });

  it('adds to declared letter-spacing instead of replacing it', () => {
    expect(widenLetterSpacing('.a { letter-spacing: 0.02em; }')).toBe(`.a { ${widened('0.02em')}; }`);
    expect(widenLetterSpacing('.a{letter-spacing:-1px}')).toBe(`.a{${widened('-1px')}}`);
    expect(widenLetterSpacing('.a{letter-spacing:0.1em !important;}')).toBe(
      `.a{--rh-ls: 0.1em !important; letter-spacing: calc(var(--rh-ls) + ${WIDE_TEXT_EM}) !important;}`,
    );
  });

  it('turns normal and unitless zero into a length calc can add to', () => {
    expect(widenLetterSpacing('.a{letter-spacing:normal}')).toBe(`.a{${widened('0em')}}`);
    expect(widenLetterSpacing('.a{letter-spacing: 0;}')).toBe(`.a{${widened('0em')};}`);
  });

  it('leaves keywords, other properties and conditions alone', () => {
    const css = '.a{letter-spacing:inherit} .b{--letter-spacing: 2px; word-spacing: 1px} @supports (letter-spacing: 1px) { .c{color:red} }';
    expect(widenLetterSpacing(css)).toBe(css);
  });

  it('is a dev-server plugin that marks the page and rewrites stylesheets only', () => {
    const plugin = wideTextPlugin({ RH_WIDE_TEXT: '1' });
    expect(plugin.apply).toBe('serve');
    const [tag] = plugin.transformIndexHtml('<html></html>');
    expect(tag.attrs).toHaveProperty(WIDE_TEXT_MARKER);
    expect(tag.injectTo).toBe('head-prepend');
    expect(plugin.transform('.a{letter-spacing:1px}', '/src/a.css?direct').code).toContain('calc(');
    expect(plugin.transform("const a = 'letter-spacing:1px}'", '/src/a.ts')).toBeNull();
    expect(wideTextPlugin({})).toBeNull();
    expect(wideTextPlugin({ RH_WIDE_TEXT: '1', CI: '1' })).toBeNull();
  });
});
