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
];

describe('hex to token conversions keep the same colour', () => {
  it.each(CONVERTED)('%s: %s is now %s and the token still holds that value', (file, hex, token) => {
    expect(tokenValue(token)).toBe(hex.toLowerCase());
    expect(read(file).toLowerCase(), `${file} still hardcodes ${hex}`).not.toContain(hex.toLowerCase());
    expect(read(file), `${file} should use ${token}`).toContain(token);
  });

  it('defines the Home heading tokens now so the Home screen can adopt them after the Home redesign merges', () => {
    expect(tokenValue('--home-heading-gold')).toBe('#f3c464');
    expect(tokenValue('--home-heading-muted')).toBe('#c4c1cc');
  });
});
