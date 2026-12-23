/**
 * Summarise fritzTierSim.ts output (devtools only):
 *
 *   npx tsx scripts/fritzTierSimReport.ts <file.jsonl>...
 *
 * One row per (a,b) pairing: games, A win % with a 95% Wilson interval, A's average margin, skunk rates (winner with
 * the loser under 30, the Daily Fritz definition) and the average final scores.
 */
import { readFileSync } from 'node:fs';

interface Game { a: string; b: string; sa: number; sb: number }
const rows = new Map<string, Game[]>();
for (const file of process.argv.slice(2)) {
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim().startsWith('{')) continue;
    const g = JSON.parse(line) as Game;
    const key = `${g.a} | ${g.b}`;
    (rows.get(key) ?? rows.set(key, []).get(key)!).push(g);
  }
}
function wilson(w: number, n: number): [number, number] {
  const z = 1.96; const p = w / n; const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d; const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [c - h, c + h];
}
console.log('| A | B | games | A win % (95% CI) | A avg margin | A skunks B % | B skunks A % | avg final A/B |');
console.log('|---|---|---|---|---|---|---|---|');
for (const [key, games] of [...rows.entries()].sort()) {
  const [a, b] = key.split(' | '); const n = games.length;
  const wins = games.filter((g) => g.sa > g.sb).length;
  const [lo, hi] = wilson(wins, n);
  const margin = games.reduce((s, g) => s + g.sa - g.sb, 0) / n;
  const aSk = games.filter((g) => g.sa > g.sb && g.sb < 30).length / n * 100;
  const bSk = games.filter((g) => g.sb > g.sa && g.sa < 30).length / n * 100;
  const fa = games.reduce((s, g) => s + g.sa, 0) / n; const fb = games.reduce((s, g) => s + g.sb, 0) / n;
  console.log(`| ${a} | ${b} | ${n} | ${(wins / n * 100).toFixed(1)} (${(lo * 100).toFixed(1)}-${(hi * 100).toFixed(1)}) | ${margin >= 0 ? '+' : ''}${margin.toFixed(1)} | ${aSk.toFixed(1)} | ${bSk.toFixed(1)} | ${fa.toFixed(0)}/${fb.toFixed(0)} |`);
}
