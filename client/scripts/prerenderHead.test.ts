/**
 * Pins the <head> every prerendered route ships, and the crawl files generated beside them.
 *
 * Runs `applyHead` over client/index.html for each entry in PRERENDER_ROUTES, which is exactly what prerender.mjs does to
 * dist/index.html, so no vite build is needed. Set PRERENDER_DIST=1 after a build to also check the files in client/dist
 * (the SEO/share audit, docs/audits/seo-share-audit-2026-12-23.md, did this once by hand).
 *
 * What a failure here means: a route would share a title or description with another, point its canonical at a URL that
 * is not the route, lose a social card tag, or an account page would be offered to search engines.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error build script module, not part of the app's TS program.
import { applyHead, buildRobotsTxt, buildSitemap, SITE_ORIGIN } from './prerenderHead.mjs';
// @ts-expect-error build script module, not part of the app's TS program.
import { IMAGE_ALT, PRERENDER_ROUTES } from './prerenderRoutes.mjs';
// @ts-expect-error build script module, not part of the app's TS program.
import { NOINDEX } from './prerenderNav.mjs';
import { resolveAppRoute } from '../src/routing/appRoutePath';

type Route = { path: string; output?: string; title: string; description: string; heading: string; image: string };

const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(clientDir, '..');
const template = readFileSync(path.join(clientDir, 'index.html'), 'utf8');
const vercel = JSON.parse(readFileSync(path.join(repoRoot, 'vercel.json'), 'utf8')) as {
  rewrites: { source: string; destination: string }[];
};
const routes = PRERENDER_ROUTES as Route[];
const noindex = (route: Route) => (NOINDEX as Set<string>).has(route.path);
const indexable = routes.filter((route) => !noindex(route));

const tag = (html: string, selector: string): string | undefined =>
  html.match(new RegExp(`<meta ${selector} content="([^"]*)"`))?.[1]?.replaceAll('&quot;', '"').replaceAll('&amp;', '&');
const titleOf = (html: string) => html.match(/<title>([^<]*)<\/title>/)?.[1];
const canonicalOf = (html: string) => html.match(/<link rel="canonical" href="([^"]*)"/)?.[1];

/** Mirrors the DENYLIST in src/dailyFritz/dailyFritzCopy.noStrengthClaims.test.tsx (#766). Keep the two in step. */
const STRENGTH_CLAIMS: RegExp[] = [
  /\belite\b/i,
  /\bmaster\b/i,
  /\brookie\b/i,
  /\bstandard (fritz|tier|level|difficulty)\b/i,
  /\b(fritz|tier|level|difficulty) standard\b/i,
  /\bstrongest\b/i,
  /\bbrutal\b/i,
  /\bweaker\b/i,
  /\beasier\b/i,
  /\bsofter\b/i,
  /\bharder\b/i,
  /\bstronger\b/i,
  /\btougher\b/i,
  /\bcasual (opponent|tier)\b/i,
  /\bstrong (play|opponent)\b/i,
  /\bsame fritz\b/i,
  /\bbeginner\b/i,
  /\bexpert\b/i,
];

describe.each(routes.map((route) => [route.path, route] as const))('head of %s', (_path, route) => {
  const html = applyHead(template, route) as string;

  it('has its own title and a description of a sensible length', () => {
    expect(titleOf(html)).toBe(route.title.replaceAll('&', '&amp;'));
    expect(route.title.length).toBeGreaterThan(8);
    expect(route.title.length).toBeLessThanOrEqual(65);
    expect(route.description.length).toBeGreaterThanOrEqual(50);
    expect(route.description.length).toBeLessThanOrEqual(160);
    expect(tag(html, 'name="description"')).toBe(route.description);
    expect(route.heading.length).toBeGreaterThan(0);
  });

  it('carries the full social card: Open Graph, size, alt text and Twitter', () => {
    const image = `${SITE_ORIGIN}${route.image}`;
    expect(tag(html, 'property="og:title"')).toBe(route.title);
    expect(tag(html, 'property="og:description"')).toBe(route.description);
    expect(tag(html, 'property="og:image"')).toBe(image);
    expect(tag(html, 'property="og:image:type"')).toBe('image/png');
    expect(tag(html, 'property="og:image:width"')).toBe('1200');
    expect(tag(html, 'property="og:image:height"')).toBe('630');
    expect(tag(html, 'property="og:image:alt"')).toBe((IMAGE_ALT as Record<string, string>)[route.image]);
    expect(tag(html, 'property="og:image:alt"')!.length).toBeGreaterThan(10);
    expect(tag(html, 'property="og:type"')).toBe('website');
    expect(tag(html, 'property="og:site_name"')).toBe('Racehorse Dominoes');
    expect(tag(html, 'property="og:locale"')).toBe('en_US');
    expect(tag(html, 'name="twitter:card"')).toBe('summary_large_image');
    expect(tag(html, 'name="twitter:title"')).toBe(route.title);
    expect(tag(html, 'name="twitter:description"')).toBe(route.description);
    expect(tag(html, 'name="twitter:image"')).toBe(image);
    expect(tag(html, 'name="twitter:image:alt"')).toBe((IMAGE_ALT as Record<string, string>)[route.image]);
  });

  it('keeps the shared head furniture', () => {
    expect(html).toContain('<html lang="en">');
    expect(tag(html, 'name="theme-color"')).toBe('#04070c');
    expect(html).toContain('rel="apple-touch-icon"');
    expect(html).toContain('rel="icon"');
  });

  if (noindex(route)) {
    it('is kept out of search results and names no canonical URL', () => {
      expect(tag(html, 'name="robots"')).toMatch(/noindex/);
      expect(canonicalOf(html)).toBeUndefined();
      expect(tag(html, 'property="og:url"')).toBeUndefined();
    });
  } else {
    it('is indexable, with a canonical and og:url equal to its own URL', () => {
      const url = `${SITE_ORIGIN}${route.path}`;
      expect(canonicalOf(html)).toBe(url);
      expect(tag(html, 'property="og:url"')).toBe(url);
      expect(tag(html, 'name="robots"')).toBeUndefined();
    });
  }

  // Every route that mentions Daily Fritz anywhere in its head or shell text, not only the /daily-fritz paths.
  if (/daily fritz/i.test(`${route.title} ${route.description} ${route.heading} ${(route as Route & { body?: string }).body ?? ''} ${(IMAGE_ALT as Record<string, string>)[route.image]}`)) {
    it('makes no Fritz strength claim', () => {
      const text = `${route.title} ${route.description} ${route.heading} ${(route as Route & { body?: string }).body ?? ''} ${(IMAGE_ALT as Record<string, string>)[route.image]}`;
      expect(STRENGTH_CLAIMS.filter((re) => re.test(text)).map(String)).toEqual([]);
    });
  }
});

describe('across routes', () => {
  it('no two indexable routes share a title or a description', () => {
    expect(new Set(indexable.map((route) => route.title)).size).toBe(indexable.length);
    expect(new Set(indexable.map((route) => route.description)).size).toBe(indexable.length);
  });

  it('every social image has alt text, and Puzzle Rush uses the ruled headline', () => {
    for (const route of routes) expect((IMAGE_ALT as Record<string, string>)[route.image], route.image).toBeTruthy();
    const rush = routes.find((route) => route.path === '/puzzle-rush');
    expect(rush?.image).toBe('/dailypuzzleHOMEBG.png');
    expect((IMAGE_ALT as Record<string, string>)['/dailypuzzleHOMEBG.png']).toBe('Puzzle Rush. 15 puzzles. Two minutes. Beat the clock.');
  });

  it('prerenders the public Puzzle Rush hub as an indexable route', () => {
    expect(indexable.map((route) => route.path)).toContain('/puzzle-rush');
  });

  it('keeps player profiles, settings, private rooms and tournament pages (template shells) noindex', () => {
    for (const p of ['/players', '/settings', '/multiplayer/private', '/tournament/detail', '/tournament/result', '/account']) {
      expect(NOINDEX.has(p), p).toBe(true);
    }
  });
});

describe('sitemap.xml and robots.txt', () => {
  const sitemap = buildSitemap(routes) as string;
  const robots = buildRobotsTxt() as string;

  it('lists exactly the indexable routes, each once, nothing noindex', () => {
    const locs = [...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1]);
    expect(locs).toEqual(indexable.map((route) => `${SITE_ORIGIN}${route.path}`));
    expect(new Set(locs).size).toBe(locs.length);
    for (const route of routes.filter(noindex)) expect(locs).not.toContain(`${SITE_ORIGIN}${route.path}`);
  });

  it('points at the sitemap and does not hide noindex pages from the crawler that must read the tag', () => {
    expect(robots).toContain('User-agent: *');
    expect(robots).toContain('Allow: /');
    expect(robots).toContain(`Sitemap: ${SITE_ORIGIN}/sitemap.xml`);
    // A Disallow stops a crawler fetching the page, so it never sees the noindex tag and may still list the bare URL.
    expect(robots).not.toMatch(/^Disallow:/m);
  });
});

describe('every public or account path has the shell its head promises', () => {
  const rewrite = (source: string) => vercel.rewrites.find((rule) => rule.source === source)?.destination;

  it.each([
    ['/puzzle-rush', '/puzzle-rush.html'],
    ['/stats', '/account.html'],
    ['/friends', '/account.html'],
    ['/games', '/account.html'],
    ['/rating-history', '/account.html'],
    ['/learn/recorder', '/account.html'],
    ['/learn/guided-annotator', '/account.html'],
    ['/admin/daily-fritz-health', '/account.html'],
  ])('%s is served from %s, not the home shell', (source, destination) => {
    expect(rewrite(source)).toBe(destination);
  });

  it('keeps the catch-all last', () => {
    expect(vercel.rewrites.at(-1)!.source).toBe('/(.*)');
  });

  /** First matching rewrite, the way Vercel evaluates them: `:name` is one path segment, `(.*)` is anything. */
  const firstMatch = (pathname: string) =>
    vercel.rewrites.find((rule) => new RegExp(`^${rule.source.replace(/:[A-Za-z]+/g, '[^/]+').replace('(.*)', '.*')}$`).test(pathname))?.destination;

  it.each([
    // Invite and return-path deep links (returnPath.ts accepts only /players/<name>) keep the profile shell.
    ['/players/Some_Name', '/players.html'],
    ['/players/abc', '/players.html'],
    ['/tournament/abc', '/tournament-detail.html'],
    ['/tournament/abc/result', '/tournament-result.html'],
    ['/tournament/history', '/tournament-detail.html'],
    // No /s/... or invite route exists in the app; such paths reach the SPA through the catch-all and resolve to home.
    ['/s/abc', '/index.html'],
    ['/invite/abc', '/index.html'],
  ])('%s is served by %s, not shadowed by a new rewrite', (pathname, destination) => {
    expect(firstMatch(pathname)).toBe(destination);
  });

  it('every new account-shell source is an exact path the app resolves', () => {
    for (const rule of vercel.rewrites.filter((r) => r.destination === '/account.html')) {
      expect(resolveAppRoute(rule.source).mode, rule.source).not.toBe('home');
    }
  });
});

describe('the home shell template', () => {
  it('links only routes the app resolves, so the hidden crawl nav has no dead ends', () => {
    const hrefs = [...template.matchAll(/<a href="([^"]+)"/g)].map((match) => match[1]!);
    expect(hrefs.length).toBeGreaterThan(3);
    for (const href of hrefs) expect(href === '/' || resolveAppRoute(href).mode !== 'home', href).toBe(true);
  });

  it('links the favicon set the brand generator writes', () => {
    expect(template).toContain('href="/favicon.ico"');
    expect(template).toContain('href="/favicon-32.png"');
    expect(template).toContain('href="/favicon-16.png"');
  });
});

describe.runIf(process.env.PRERENDER_DIST === '1' && existsSync(path.join(clientDir, 'dist/index.html')))('built output (client/dist)', () => {
  it.each(routes.map((route) => [route.path, route] as const))('%s matches applyHead and has one h1', (_path, route) => {
    const file = path.join(clientDir, 'dist', route.path === '/' ? 'index.html' : (route.output ?? `${route.path.slice(1)}.html`));
    const built = readFileSync(file, 'utf8');
    expect(titleOf(built)).toBe(route.title.replaceAll('&', '&amp;'));
    expect(tag(built, 'name="description"')).toBe(route.description);
    expect(built.match(/<h1>/g)?.length).toBe(1);
    expect(canonicalOf(built)).toBe(noindex(route) ? undefined : `${SITE_ORIGIN}${route.path}`);
  });

  it('wrote sitemap.xml and robots.txt that match the generators', () => {
    expect(readFileSync(path.join(clientDir, 'dist/sitemap.xml'), 'utf8')).toBe(buildSitemap(routes));
    expect(readFileSync(path.join(clientDir, 'dist/robots.txt'), 'utf8')).toBe(buildRobotsTxt());
  });
});
