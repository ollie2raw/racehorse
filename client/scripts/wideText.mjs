/**
 * Wide-text fit check (docs/LANE_COMMON.md, "Cycle rules"). The Linux CI runner draws the same fonts wider than a Mac, so text that fits
 * by a few pixels locally can fail there. With RH_WIDE_TEXT=1 the dev server adds 0.04em of tracking to all page text, about 8% wider.
 * It changes the CSS the page is served, so it covers every browser context a spec creates. Dev server only, off by default, never in CI.
 * Not covered: letter-spacing set in a component's inline style, and text drawn on a canvas.
 */
export const WIDE_TEXT_EM = '0.04em';
export const WIDE_TEXT_MARKER = 'data-rh-wide-text';

export function wideTextEnabled(env = process.env) {
  return env.RH_WIDE_TEXT === '1' && !env.CI && !env.VERCEL;
}

const DECLARATION = /(?<![-\w])letter-spacing\s*:\s*([^;{}!]+?)(\s*!important)?(?=\s*[;}])/g;
const KEYWORD = /^(inherit|initial|unset|revert|revert-layer)$/;

// A declared value is kept in --rh-ls and widened. The property is inherited, so a child without its own letter-spacing keeps its parent's.
export function widenLetterSpacing(css) {
  return css.replace(DECLARATION, (declaration, value, important = '') => {
    if (KEYWORD.test(value)) return declaration;
    // calc() cannot add a length to `normal` or to a unitless zero.
    const length = value === 'normal' || value === '0' ? '0em' : value;
    return `--rh-ls: ${length}${important}; letter-spacing: calc(var(--rh-ls) + ${WIDE_TEXT_EM})${important}`;
  });
}

export function wideTextPlugin(env = process.env) {
  if (!wideTextEnabled(env)) return null;
  return {
    name: 'wide-text-fit-check',
    apply: 'serve',
    // The first layer declared is the weakest one, so this only reaches elements no stylesheet gives a letter-spacing.
    transformIndexHtml: () => [
      {
        tag: 'style',
        attrs: { [WIDE_TEXT_MARKER]: '' },
        children: `@layer rh-wide-text { * { letter-spacing: calc(var(--rh-ls, 0em) + ${WIDE_TEXT_EM}); } }`,
        injectTo: 'head-prepend',
      },
    ],
    // Runs after Vite's own CSS step, so @imported files are already inlined.
    transform(code, id) {
      if (!/\.css($|\?)/.test(id)) return null;
      return { code: widenLetterSpacing(code), map: null };
    },
  };
}
