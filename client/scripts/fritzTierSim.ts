/**
 * Fritz tier audit simulation (devtools only; no production data). One worker handles one pairing and a seed range:
 *
 *   npx tsx scripts/fritzTierSim.ts <A> <B> <seedFrom> <seedTo>
 *
 * Players: casual | standard | hard | master (the Play-vs-Fritz search bot, chooseBotMove),
 * off-rookie | off-standard | off-elite | off-master (the official game-core policy Daily Fritz uses),
 * ref (fixed heuristic: highest immediate score, then most pips, stable ties).
 * Every seed is played twice with the seats swapped. Search bounds run in node-budget mode so the result does not
 * depend on CPU load. Prints one JSON line per game: {a,b,seed,swap,sa,sb}.
 */
import {
  applyPlayMove,
  drawUntilPlayableOrEmpty,
  getLegalMoves,
  type BotMatchState,
  type BotPlayerId,
} from '../src/modules/match/runtime/botEngine.ts';
import { chooseOfficialFritzBotChoice } from '../src/modules/match/runtime/gameCoreAdapter.ts';
import { chooseBotMove, toBotVisibleState, type BotDifficulty } from '../src/modules/fritz/botHeuristics.ts';
import { setSearchBudgetMode } from '../src/modules/fritz/searchBudget.ts';
import type { Tile } from '../src/types.ts';

setSearchBudgetMode('nodes');
const WIN = 60;

function rngFor(seed: number): () => number {
  let s = seed;
  return () => {
    s |= 0; s = (s + 0x6d2b79f5) | 0;
    const t = Math.imul(s ^ (s >>> 15), 1 | s);
    const u = t + (Math.imul(t ^ (t >>> 7), 61 | t) ^ t);
    return ((u ^ (u >>> 14)) >>> 0) / 4294967296;
  };
}
const DECK: Tile[] = [];
for (let h = 0; h <= 6; h++) for (let l = 0; l <= h; l++) DECK.push({ low: l, high: h });
function shuffled(r: () => number): Tile[] {
  const o = [...DECK];
  for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; }
  return o;
}
function swap(s: BotMatchState): BotMatchState {
  return {
    ...s,
    players: { bot: s.players.you, you: s.players.bot },
    currentPlayer: s.currentPlayer === 'bot' ? 'you' : 'bot',
    lastHandWinner: s.lastHandWinner === 'bot' ? 'you' : s.lastHandWinner === 'you' ? 'bot' : null,
    winnerId: s.winnerId === 'bot' ? 'you' : s.winnerId === 'you' ? 'bot' : null,
    opponentPassedOnEnds: [], opponentKnownMissing: [], opponentMissingEvidence: [],
  };
}
function deal(r: () => number, sc: { you: number; bot: number }, n: number): BotMatchState {
  const d = shuffled(r); const by = d.slice(14);
  return {
    players: { you: { hand: d.slice(0, 7), score: sc.you }, bot: { hand: d.slice(7, 14), score: sc.bot } },
    board: null, boneyard: by, deadTiles: by.slice(by.length - 2), handOpen: false,
    currentPlayer: n % 2 === 1 ? 'you' : 'bot', consecutivePasses: 0, handNumber: n, turnIndex: 0,
    handOver: false, gameOver: false, winnerId: null, winningScore: WIN, lastHandWinner: null, lastHandReason: null,
    dealSize: 7, opponentPassedOnEnds: [], opponentDrawCount: 0, opponentKnownMissing: [], opponentMissingEvidence: [],
  } as BotMatchState;
}

function refMove(state: BotMatchState, p: BotPlayerId) {
  const plays = getLegalMoves(state, p).filter((m) => m.type === 'play');
  if (!plays.length) return null;
  let best = plays[0]; let bs = -1;
  for (const m of plays) {
    const r = applyPlayMove(state, p, m);
    const gain = r.state.players[p].score - state.players[p].score;
    const s = gain * 100 + (m.tile ? m.tile.low + m.tile.high : 0);
    if (s > bs) { bs = s; best = m; }
  }
  return best;
}
function pick(kind: string, state: BotMatchState, p: BotPlayerId) {
  const view = p === 'bot' ? state : swap(state);
  if (kind === 'ref') return refMove(state, p);
  if (kind.startsWith('off-')) {
    const t = kind.slice(4);
    const diff: BotDifficulty = t === 'rookie' ? 'casual' : t === 'elite' ? 'hard' : (t as BotDifficulty);
    return chooseOfficialFritzBotChoice(view, diff)?.move ?? null;
  }
  const c = chooseBotMove(toBotVisibleState(view), kind as BotDifficulty);
  return c?.move ?? null;
}
// Returns the final scores [score of seat 'bot', score of seat 'you'].
function play(seed: number, botKind: string, youKind: string): [number, number] {
  const r = rngFor(seed); const kind: Record<BotPlayerId, string> = { bot: botKind, you: youKind };
  let s = deal(r, { you: 0, bot: 0 }, 1);
  let guard = 0;
  while (!s.gameOver && guard++ < 20000) {
    if (s.handOver) { s = deal(r, { you: s.players.you.score, bot: s.players.bot.score }, s.handNumber + 1); continue; }
    const p = s.currentPlayer;
    const legal = getLegalMoves(s, p);
    if (legal.length === 0 || (legal.length === 1 && legal[0].type === 'pass')) { s = drawUntilPlayableOrEmpty(s, p).state; continue; }
    const mv = pick(kind[p], s, p);
    if (!mv) { s = drawUntilPlayableOrEmpty(s, p).state; continue; }
    s = applyPlayMove(s, p, mv).state;
  }
  return [s.players.bot.score, s.players.you.score];
}

const [A, B, from, to] = [process.argv[2], process.argv[3], Number(process.argv[4]), Number(process.argv[5])];
for (let seed = from; seed < to; seed++) {
  const [x1, y1] = play(seed, A, B); // A in seat bot
  console.log(JSON.stringify({ a: A, b: B, seed, swap: 0, sa: x1, sb: y1 }));
  const [x2, y2] = play(seed, B, A); // B in seat bot
  console.log(JSON.stringify({ a: A, b: B, seed, swap: 1, sa: y2, sb: x2 }));
}
