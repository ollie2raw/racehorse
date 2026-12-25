/** One shell breakpoint shared by Tailwind and PostCSS custom media. */
export const WIDE_SHELL_QUERY = '(min-width: 769px) and (min-height: 600px)';
export const COMPACT_SHELL_QUERY = `not all and ${WIDE_SHELL_QUERY}`;
/** Tallest landscape viewport (CSS px) that gets the short-landscape layout: covers iPhone Pro Max (956x440). */
export const SHORT_LANDSCAPE_MAX_HEIGHT = 440;
export const SHORT_LANDSCAPE_QUERY = `(orientation: landscape) and (max-height: ${SHORT_LANDSCAPE_MAX_HEIGHT}px)`;
