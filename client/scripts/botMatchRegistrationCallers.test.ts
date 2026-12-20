/**
 * The unrated Quick Match practice game is safe because the client has exactly ONE place that registers a Fritz game with the server for rating, and a
 * game with no user never reaches it. This pins the "exactly one": a second caller of the registration or abandon endpoints is a visible change that has
 * to come through here (docs/quick-match-fritz-backfill-design.md section 7).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === 'node_modules' ? [] : files(p);
    return /\.(ts|tsx)$/.test(name) && !/\.(test|behaviorTests)\./.test(name) ? [p] : [];
  });
}
/** Source with comments removed: the scan is about code, not about what a comment says. */
const code = (f: string) => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
const callers = (needle: RegExp) => files(src).filter((f) => needle.test(code(f))).map((f) => relative(src, f)).sort();

describe('client call sites that register or settle a Fritz game for rating', () => {
  it('startLocalBotMatch is defined in botMatchApi and called only by useStandaloneFritzRatingSession', () => {
    expect(callers(/\bstartLocalBotMatch\b/)).toEqual(['modules/match/api/botMatchApi.ts', 'modules/match/hooks/useStandaloneFritzRatingSession.ts']);
  });

  it('the start endpoint path appears only in the API module', () => {
    expect(callers(/bot-matches\/local\/start/)).toEqual(['modules/match/api/botMatchApi.ts']);
  });

  it('the unrated practice launch (route, offer, chip, context) never mentions a registration or rating call', () => {
    for (const f of ['matchmaking/QuickMatchFritzOffer.tsx', 'matchmaking/useQuickMatchFritzOffer.ts', 'matchmaking/fritzOfferTiming.ts', 'bot/UnratedPracticeChip.tsx', 'bot/unratedPracticeContext.ts']) {
      expect(code(join(src, f)), f).not.toMatch(/startLocalBotMatch|bot-matches|glicko|insertRankedGame|\/api\/ranking/i);
    }
  });
});
