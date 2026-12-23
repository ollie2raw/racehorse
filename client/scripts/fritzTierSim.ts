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
 *
 * Public pass/draw evidence: by default each search-bot seat is told which pips its opponent was missing when the
 * opponent had to draw (the same public fact the shipped client records, mirrored for both seats). Set
 * SIM_INFERENCE=0 for the older harness behaviour in which only the 'bot' seat received it. Summarise the output
 * with scripts/fritzTierSimReport.ts.
 */
import {
  applyPlayMove,
  drawUntilPlayableOrEmpty,
  getLegalMoves,
  getMatchableOpenEnds,
  type BotMatchState,
  type BotPlayerId,
} from '../src/modules/match/runtime/botEngine.ts';
import { chooseOfficialFritzBotChoice } from '../src/modules/match/runtime/gameCoreAdapter.ts';
import { chooseBotMove, toBotVisibleState, type BotDifficulty } from '../src/modules/fritz/botHeuristics.ts';
import { setSearchBudgetMode } from '../src/modules/fritz/searchBudget.ts';
import type { Tile } from '../src/types.ts';

setSearchBudgetMode('nodes');
const WIN = 60;
const INFERENCE = process.env.SIM_INFERENCE !== '0';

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
type Evidence = { known: number[]; evidence: Array<{ pip: number; handNumber: number; turnIndex: number }> };
const noEvidence = (): Record<BotPlayerId, Evidence> => ({ bot: { known: [], evidence: [] }, you: { known: [], evidence: [] } });
let seen = noEvidence();

/** Public fact: a player with no play, drawing from a boneyard above the locked count, lacked every open end. */
function recordDrawEvidence(state: BotMatchState, drawer: BotPlayerId): void {
  if (!INFERENCE || !state.board || state.boneyard.length <= 2) return;
  const watcher: BotPlayerId = drawer === 'bot' ? 'you' : 'bot';
  const ends = getMatchableOpenEnds(state.board).map((x) => x.matchValue);
  const e = seen[watcher];
  for (const pip of ends) {
    if (!e.known.includes(pip)) e.known.push(pip);
    if (!e.evidence.some((x) => x.pip === pip && x.handNumber === state.handNumber && x.turnIndex === (state.turnIndex ?? 0))) {
      e.evidence.push({ pip, handNumber: state.handNumber, turnIndex: state.turnIndex ?? 0 });
    }
  }
}

function pick(kind: string, state: BotMatchState, p: BotPlayerId) {
  const base = p === 'bot' ? state : swap(state);
  const view = INFERENCE
    ? { ...base, opponentKnownMissing: [...seen[p].known], opponentMissingEvidence: [...seen[p].evidence] }
    : base;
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
  seen = noEvidence();
  let s = deal(r, { you: 0, bot: 0 }, 1);
  let guard = 0;
  while (!s.gameOver && guard++ < 20000) {
    if (s.handOver) { seen = noEvidence(); s = deal(r, { you: s.players.you.score, bot: s.players.bot.score }, s.handNumber + 1); continue; }
    const p = s.currentPlayer;
    const legal = getLegalMoves(s, p);
    if (legal.length === 0 || (legal.length === 1 && legal[0].type === 'pass')) { recordDrawEvidence(s, p); s = drawUntilPlayableOrEmpty(s, p).state; continue; }
    const mv = pick(kind[p], s, p);
    if (!mv) { recordDrawEvidence(s, p); s = drawUntilPlayableOrEmpty(s, p).state; continue; }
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
