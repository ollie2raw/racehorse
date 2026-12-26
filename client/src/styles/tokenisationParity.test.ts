/**
 * Hex-to-token conversions must not change a rendered colour. jsdom cannot resolve var() from tokens.css, so this reads the files:
 * every converted spot lists the hex it used to carry and the token that now replaces it, and the token must still hold that exact
 * value. If someone retunes a token, this fails and the conversion has to be revisited on purpose.
 */
import { describe, expect, it } from 'vitest';

const nodeFs = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync: (path: string, enc: 'utf8') => string };
const read = (path: string) => readFileSync(path, 'utf8'); // vitest runs from client/

const tokensCss = read('src/styles/tokens.css');

function tokenValue(name: string): string {
  const match = tokensCss.match(new RegExp(`^\\s*${name}\\s*:\\s*(#[0-9a-fA-F]{6})\\s*;`, 'm'));
  expect(match, `tokens.css must define ${name} as a hex value`).not.toBeNull();
  return (match as RegExpMatchArray)[1].toLowerCase();
}

/** file, the hex it used to carry, the token that replaces it. */
const CONVERTED: ReadonlyArray<readonly [string, string, string]> = [
  ['src/ghost/GhostSetupScreen.tsx', '#4FC3F7', '--accent-ghost'],
  ['src/bot/PlayVsFritz.tsx', '#4ADE80', '--tier-rookie'],
  ['src/bot/PlayVsFritz.tsx', '#3B82F6', '--pvf-tier-standard'],
  ['src/bot/PlayVsFritz.tsx', '#E7B64A', '--tier-elite'],
  ['src/bot/PlayVsFritz.tsx', '#A855F7', '--pvf-tier-master'],
  ['src/bot/botMatch.css', '#4ade80', '--tier-rookie'],
  ['src/match/match-live-theme.css', '#e7b64a', '--tier-elite'],
  ['src/match/match-live-theme.css', '#04070c', '--bg-obsidian'],
  ['src/styles/board/skins/racehorse-matte.css', '#e7b64a', '--tier-elite'],
  ['src/styles/board/skins/racehorse-matte.css', '#04070c', '--bg-obsidian'],
  ['src/dailyFritz/dailyFritz.css', '#04070c', '--bg-obsidian'],
  ['src/practice/noBrainerLab.css', '#04070c', '--bg-obsidian'],
  ['src/styles/_pvf-layout.css', '#04070c', '--bg-obsidian'],
  ['src/styles/_pvf-layout.css', '#3B82F6', '--pvf-tier-standard'],
  ['src/styles/_pvf-layout.css', '#A855F7', '--pvf-tier-master'],
  ['src/styles/match-hud-polish.css', '#e7b64a', '--tier-elite'],
  ['src/live/liveNow.css', '#e7b64a', '--tier-elite'],
  ['src/social/LeaderboardScreen.tsx', '#E7B64A', '--tier-elite'],
  ['src/journey/devHarness/PuzzleSprintDevHarness.tsx', '#04070c', '--bg-obsidian'],
  ['src/screens/HomeScreen.tsx', '#F3C464', '--home-heading-gold'],
  ['src/screens/HomeScreen.tsx', '#C4C1CC', '--home-heading-muted'],
  ['src/screens/HomeScreen.tsx', '#727083', '--home-subtitle'],
  ['src/screens/HomeScreen.tsx', '#0A0E17', '--home-page-bg'],
  ['src/screens/HomeScreen.tsx', '#050911', '--home-rh-bg'],
  ['src/screens/HomeScreen.tsx', '#09101A', '--home-rh-panel'],
  ['src/screens/HomeScreen.tsx', '#0B121D', '--home-rh-panel-2'],
  ['src/screens/HomeScreen.tsx', '#D7A64A', '--home-rh-brass'],
  ['src/screens/HomeScreen.tsx', '#4A8FD4', '--home-rh-blue'],
  ['src/screens/HomeScreen.tsx', '#67D957', '--home-rh-green'],
  ['src/screens/HomeScreen.tsx', '#8B5CF6', '--home-rh-violet'],
  ['src/screens/HomeScreen.tsx', '#20D1C7', '--home-rh-cyan'],
  ['src/screens/HomeScreen.tsx', '#F2A63A', '--home-rh-orange'],
  ['src/screens/HomeScreen.tsx', '#F2EEE8', '--home-rh-text'],
  ['src/screens/HomeScreen.tsx', '#7A778A', '--home-rh-muted'],
];

describe('hex to token conversions keep the same colour', () => {
  it.each(CONVERTED)('%s: %s is now %s and the token still holds that value', (file, hex, token) => {
    expect(tokenValue(token)).toBe(hex.toLowerCase());
    expect(read(file).toLowerCase(), `${file} still hardcodes ${hex}`).not.toContain(hex.toLowerCase());
    expect(read(file), `${file} should use ${token}`).toContain(token);
  });

  it('HomeScreen themeVars maps each --rh-* variable to its --home-rh-* token', () => {
    const src = read('src/screens/HomeScreen.tsx');
    for (const name of ['bg', 'panel', 'panel-2', 'brass', 'blue', 'green', 'violet', 'cyan', 'orange', 'text', 'muted']) {
      expect(src).toContain(`'--rh-${name}': 'var(--home-rh-${name})'`);
    }
  });
});
