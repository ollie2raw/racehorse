/**
 * The <head> rewriting and crawl files behind prerender.mjs.
 *
 * Extracted (like prerenderNav.mjs and prerenderRoutes.mjs) because prerender.mjs writes files at import time, so nothing
 * about the head could be asserted without a build. prerenderHead.test.ts runs these over client/index.html.
 */
import { NOINDEX, isIndexable } from './prerenderNav.mjs';
import { IMAGE_ALT } from './prerenderRoutes.mjs';

export const SITE_ORIGIN = 'https://playracehorse.com';

export function escapeHtml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function replaceMeta(html, selector, value) {
  const pattern = new RegExp(`(<meta ${selector} content=")[^"]*("\\s*/?>)`);
  if (!pattern.test(html)) throw new Error(`Missing metadata template: ${selector}`);
  // A function replacer, so "$" in a title or description is never read as a replacement pattern.
  return html.replace(pattern, (_match, open, close) => `${open}${escapeHtml(value)}${close}`);
}

/**
 * Title, description, canonical, Open Graph and Twitter tags for one route. A noindex route (a per-user or per-URL
 * template shell) gets a robots meta instead of a canonical and og:url: one shell file serves many URLs, so any single
 * URL written into it would be wrong for all the others.
 */
export function applyHead(template, route) {
  const url = `${SITE_ORIGIN}${route.path}`;
  const image = `${SITE_ORIGIN}${route.image}`;
  const alt = IMAGE_ALT[route.image];
  if (!alt) throw new Error(`No image alt text for ${route.image}`);

  let html = template.replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(route.title)}</title>`);
  html = replaceMeta(html, 'name="description"', route.description);
  html = replaceMeta(html, 'property="og:title"', route.title);
  html = replaceMeta(html, 'property="og:description"', route.description);
  html = replaceMeta(html, 'property="og:image"', image);
  html = replaceMeta(html, 'property="og:image:alt"', alt);
  html = replaceMeta(html, 'name="twitter:title"', route.title);
  html = replaceMeta(html, 'name="twitter:description"', route.description);
  html = replaceMeta(html, 'name="twitter:image"', image);
  html = replaceMeta(html, 'name="twitter:image:alt"', alt);

  if (isIndexable(route)) {
    html = html.replace(/<link rel="canonical" href="[^"]*"\s*\/>/, `<link rel="canonical" href="${url}" />`);
    html = replaceMeta(html, 'property="og:url"', url);
  } else {
    const anchor = /(<meta name="description" content="[^"]*"\s*\/>)/;
    // Fail the build rather than ship a "noindex" route without its robots meta.
    if (!anchor.test(html)) throw new Error(`Cannot add robots meta to ${route.path}: description meta not found`);
    html = html
      .replace(/\s*<link rel="canonical" href="[^"]*"\s*\/>/, '')
      .replace(/\s*<meta property="og:url" content="[^"]*"\s*\/>/, '')
      .replace(anchor, '$1\n    <meta name="robots" content="noindex, follow" />');
  }
  return html;
}

/**
 * Generated from the route list so the sitemap cannot drift from what is prerendered. Without these Vercel's catch-all
 * would serve index.html for /robots.txt and /sitemap.xml.
 */
export function buildSitemap(routes) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...routes.filter(isIndexable).map((route) => {
      const loc = `${SITE_ORIGIN}${route.path}`;
      // Leaderboards turn over daily; the rest are stable content pages.
      const changefreq = route.path.includes('leaderboard') || route.path.startsWith('/daily') ? 'daily' : 'weekly';
      const priority = route.path === '/' ? '1.0' : '0.7';
      return `  <url><loc>${loc}</loc><changefreq>${changefreq}</changefreq><priority>${priority}</priority></url>`;
    }),
    '</urlset>',
    '',
  ].join('\n');
}

/**
 * No Disallow lines. The pages that must stay out of search results say so with a robots meta, and a crawler blocked by
 * robots.txt never fetches the page, so it never sees that tag and may still list the bare URL. (The old Disallow list
 * also named /tournament/detail and /tournament/result, which are shell names, not URLs anyone visits.)
 */
export function buildRobotsTxt() {
  return [
    'User-agent: *',
    'Allow: /',
    '',
    `# Account, per-player and per-match pages carry a noindex meta tag (${[...NOINDEX].length} shells); see client/scripts/prerenderNav.mjs.`,
    `Sitemap: ${SITE_ORIGIN}/sitemap.xml`,
    '',
  ].join('\n');
}
