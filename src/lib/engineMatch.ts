// The fair-play check of the organizer area: how often each player chose Stockfish's move, from the
// analysis that the GitHub Action "Controllo fair play" (scripts/fair-play.mjs) leaves in the private
// documents tournaments/<id>/private/fairPlay (the index) and private/fairPlay-<season> (the games).
// Hints, never proof: few games, and a player who improves fast, move these numbers too.

// The index: when the analysis ran, with what, and where each season's games are
export interface EngineMatchIndex {
  at: string; // ISO date of the run
  engine: string; // the engine's name, e.g. "Stockfish 19"
  nodes: number; // nodes searched per position
  fromMove: number; // moves before this one (for each side) are the opening
  names: Record<string, string>; // Lichess id -> name in the tournament
  band: EngineBand[]; // what a player always following a quicker engine would score
  seasons: { key: string; label: string; doc: string }[];
}

// A player who plays every move of a quicker search (nodes): how often that is the reference move
export interface EngineBand {
  nodes: number;
  match: number; // % of the positions in play
  choice: number; // % of the real choices
}

// A game as the Action saves it: m holds one token per ply (see decodeMoves)
export interface EngineMatchGame {
  id: string; // Lichess id
  season: string; // the season's label
  at: number; // created, ms
  end?: number; // last move, ms
  status: string; // Lichess status
  winner?: 'white' | 'black';
  white: string; // Lichess ids of who really played
  black: string;
  finished: boolean;
  m: string;
}

// One move with what the engine thought of it
export interface PlyRecord {
  ply: number; // 1 = White's first move
  color: 'white' | 'black';
  moveNumber: number;
  san: string;
  best?: string; // the engine's first choice, SAN
  analysed: boolean; // false: no engine line for this position
  top1: boolean; // the engine's first choice
  top3: boolean; // among its three best
  inPlay: boolean; // the mover's chances were neither won nor lost (18-82%)
  forced: boolean; // the only legal move
  choice: boolean; // at least two good moves (the second within 5 points of chances of the first)
  nonObvious: boolean; // a quick search preferred another move: finding the engine's took seeing further
  cpLoss: number; // centipawns lost (capped)
  loss: number; // winning chances lost, in points (0-100)
}

// A token: "san/best/flags/cpLoss/loss", flags among t (first choice), 3 (top three), p (in play),
// f (forced), c (a real choice), o (not obvious: a quick search preferred another move); "san////" for a position the engine gave no line for
export function decodeMoves(m: string): PlyRecord[] {
  if (!m) return [];
  return m.split(' ').map((token, i) => {
    const [san = '', best = '', flags = '', cp = '', loss = ''] = token.split('/');
    const analysed = cp !== '';
    return {
      ply: i + 1,
      color: i % 2 === 0 ? 'white' : 'black',
      moveNumber: Math.floor(i / 2) + 1,
      san,
      best: best || undefined,
      analysed,
      top1: flags.includes('t'),
      top3: flags.includes('3'),
      inPlay: flags.includes('p'),
      forced: flags.includes('f'),
      choice: flags.includes('c'),
      nonObvious: flags.includes('o'),
      cpLoss: Number(cp) || 0,
      loss: Number(loss) || 0,
    };
  });
}

// A mistake: a move that loses at least this many points of winning chances
export const MISTAKE = 10;

export interface MatchSummary {
  positions: number; // positions in play from fromMove on, not forced
  top1: number; // of those, the engine's first choice
  choices: number; // of those, the real choices
  choiceTop1: number; // ... where the engine's first choice was played
  nonObvious: number; // of those, the positions that were not obvious
  nonObviousTop1: number; // ... where the engine's first choice was played
  cpLoss: number; // average centipawn loss (NaN without positions)
  mistakes: number;
  opening: number; // positions in play before fromMove, not forced
  openingTop1: number;
}

// What a set of moves (one player's) says: the positions that count are in play and not forced
export function summarize(moves: PlyRecord[], fromMove: number): MatchSummary {
  const usable = moves.filter((m) => m.analysed && m.inPlay && !m.forced);
  const counted = usable.filter((m) => m.moveNumber >= fromMove);
  const opening = usable.filter((m) => m.moveNumber < fromMove);
  const choices = counted.filter((m) => m.choice);
  return {
    positions: counted.length,
    top1: counted.filter((m) => m.top1).length,
    choices: choices.length,
    choiceTop1: choices.filter((m) => m.top1).length,
    nonObvious: counted.filter((m) => m.nonObvious).length,
    nonObviousTop1: counted.filter((m) => m.nonObvious && m.top1).length,
    cpLoss: counted.length ? counted.reduce((s, m) => s + m.cpLoss, 0) / counted.length : NaN,
    mistakes: counted.filter((m) => m.loss >= MISTAKE).length,
    opening: opening.length,
    openingTop1: opening.filter((m) => m.top1).length,
  };
}

// The 95% interval of a proportion k/n (Wilson), in percent: with few positions the true value may be
// anywhere inside
export function wilson(k: number, n: number): [number, number] {
  if (!n) return [NaN, NaN];
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [100 * Math.max(0, c - h), 100 * Math.min(1, c + h)];
}

export const pct = (k: number, n: number) => (n ? (100 * k) / n : NaN);

export interface MatchFilter {
  season?: string; // a season's label; all of them when missing
  since?: number; // games created from this time on (ms)
}

// Finished games only, always: the engine's view of a game still open (a move it would play, a
// mistake of the opponent) would help whoever reads it, the organizer included. The Action does not
// save them; a game saved before that rule is left out here
export function filterGames(games: EngineMatchGame[], f: MatchFilter): EngineMatchGame[] {
  return games.filter((g) => g.finished && (!f.season || g.season === f.season) && (f.since === undefined || g.at >= f.since));
}

// One player's side of a game
export interface PlayerGame {
  game: EngineMatchGame;
  color: 'white' | 'black';
  opponent: string;
  moves: PlyRecord[];
  summary: MatchSummary;
}

export function gamesOf(player: string, games: EngineMatchGame[], fromMove: number): PlayerGame[] {
  return games
    .filter((g) => g.white === player || g.black === player)
    .map((game) => {
      const color: 'white' | 'black' = game.white === player ? 'white' : 'black';
      const moves = decodeMoves(game.m).filter((m) => m.color === color);
      return { game, color, opponent: color === 'white' ? game.black : game.white, moves, summary: summarize(moves, fromMove) };
    })
    .sort((a, b) => a.game.at - b.game.at);
}

export interface PlayerRow {
  player: string;
  games: number;
  summary: MatchSummary;
}

// Every player of the games, the one closest to the engine in the real choices first; players with
// few positions at the bottom, where a percentage says little
export const FEW_POSITIONS = 15;

export function playerRows(games: EngineMatchGame[], fromMove: number): PlayerRow[] {
  const players = [...new Set(games.flatMap((g) => [g.white, g.black]).filter(Boolean))];
  return players
    .map((player) => {
      const mine = gamesOf(player, games, fromMove);
      return { player, games: mine.length, summary: summarize(mine.flatMap((g) => g.moves), fromMove) };
    })
    .sort((a, b) => {
      const few = Number(a.summary.positions < FEW_POSITIONS) - Number(b.summary.positions < FEW_POSITIONS);
      if (few) return few;
      // No real choice at all sorts below 0%: an empty rate is not a low one
      const by = (r: PlayerRow) => (r.summary.choices ? pct(r.summary.choiceTop1, r.summary.choices) : -1);
      const top = (r: PlayerRow) => (r.summary.positions ? pct(r.summary.top1, r.summary.positions) : -1);
      return by(b) - by(a) || top(b) - top(a) || a.player.localeCompare(b.player);
    });
}

// All the players together: the tournament's own reference
export function pooled(rows: PlayerRow[]): MatchSummary {
  const s = rows.map((r) => r.summary);
  const sum = (k: keyof MatchSummary) => s.reduce((t, x) => t + (x[k] as number), 0);
  const positions = sum('positions');
  return {
    positions,
    top1: sum('top1'),
    choices: sum('choices'),
    choiceTop1: sum('choiceTop1'),
    nonObvious: sum('nonObvious'),
    nonObviousTop1: sum('nonObviousTop1'),
    cpLoss: positions ? s.reduce((t, x) => t + (x.positions ? x.cpLoss * x.positions : 0), 0) / positions : NaN,
    mistakes: sum('mistakes'),
    opening: sum('opening'),
    openingTop1: sum('openingTop1'),
  };
}

// The result of a game for one side, in words: a finished game without a winner is a draw on Lichess
// (agreed, stalemate, repetition, or out of time with no mating material)
export function resultFor(g: EngineMatchGame, color: 'white' | 'black'): string {
  if (!g.finished) return 'in corso';
  if (g.winner) return g.winner === color ? 'vinta' : 'persa';
  return 'patta';
}

// The start of a day picked in a date field ("2026-09-01"), in the organizer's time zone: a game
// created at 00:30 that day counts from that day (Date.parse would read midnight UTC)
export function dayStart(day: string): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : undefined;
}

// Minimum real choices in both the baseline and recent windows before comparing a player against
// their own history (below this, random variation dominates).
export const MIN_BASELINE_CHOICES = 15;

export interface BaselineComparison {
  status: 'insufficient' | 'steady' | 'jump';
  mode: 'before-period' | 'earlier-seasons' | 'recent-split';
  before: MatchSummary;
  recent: MatchSummary;
  beforeGames: number;
  recentGames: number;
  // Percentage-point shift (recent - before); NaN when either window has 0 positions/choices
  deltaChoice: number;
  deltaMatch: number;
}

// Compares a player's recent engine-match rate against their own earlier games:
// - with a date filter (`since`): compares games from `since` on vs games before `since`;
// - with a season filter (`season`): compares that season vs all earlier games of the player;
// - without filters: splits the player's chronological history into an earlier half and recent half.
// Marks 'jump' only when both windows have >= MIN_BASELINE_CHOICES and the recent 95% Wilson lower
// bound sits strictly above the baseline 95% Wilson upper bound (indicator, never proof).
export function baselineShift(
  player: string,
  allGames: EngineMatchGame[],
  fromMove: number,
  opts: { season?: string; since?: number } = {}
): BaselineComparison {
  const key = player.toLowerCase();
  const mine = allGames
    .filter((g) => g.finished && (g.white.toLowerCase() === key || g.black.toLowerCase() === key))
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));

  let mode: BaselineComparison['mode'];
  let beforeList: EngineMatchGame[];
  let recentList: EngineMatchGame[];

  if (opts.since !== undefined) {
    mode = 'before-period';
    const scoped = opts.season ? mine.filter((g) => g.season === opts.season) : mine;
    beforeList = scoped.filter((g) => g.at < opts.since!);
    recentList = scoped.filter((g) => g.at >= opts.since!);
  } else if (opts.season) {
    mode = 'earlier-seasons';
    recentList = mine.filter((g) => g.season === opts.season);
    const earliest = recentList.length > 0 ? recentList[0].at : Infinity;
    beforeList = mine.filter((g) => g.season !== opts.season && g.at < earliest);
  } else {
    mode = 'recent-split';
    const split = Math.floor(mine.length / 2);
    beforeList = mine.slice(0, split);
    recentList = mine.slice(split);
  }

  const movesOf = (list: EngineMatchGame[]) => gamesOf(player, list, fromMove).flatMap((g) => g.moves);
  const before = summarize(movesOf(beforeList), fromMove);
  const recent = summarize(movesOf(recentList), fromMove);
  const deltaChoice = pct(recent.choiceTop1, recent.choices) - pct(before.choiceTop1, before.choices);
  const deltaMatch = pct(recent.top1, recent.positions) - pct(before.top1, before.positions);

  let status: BaselineComparison['status'] = 'insufficient';
  if (before.choices >= MIN_BASELINE_CHOICES && recent.choices >= MIN_BASELINE_CHOICES) {
    const [, beforeHigh] = wilson(before.choiceTop1, before.choices);
    const [recentLow] = wilson(recent.choiceTop1, recent.choices);
    status = recentLow > beforeHigh ? 'jump' : 'steady';
  }

  return {
    status,
    mode,
    before,
    recent,
    beforeGames: beforeList.length,
    recentGames: recentList.length,
    deltaChoice,
    deltaMatch,
  };
}

// Where the organizer starts the analysis: GitHub, Actions, "Run workflow"
export const FAIR_PLAY_WORKFLOW_URL = 'https://github.com/giordy/scacchi-and-chill/actions/workflows/fair-play.yml';

// The index document, read defensively; null when it holds no analysis. The season documents it names
// are always private/fairPlay-<key>
export function parseIndex(d: Record<string, unknown> | undefined): EngineMatchIndex | null {
  if (!d || typeof d.at !== 'string' || !Array.isArray(d.seasons)) return null;
  const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);
  const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  const seasons = (d.seasons as Record<string, unknown>[])
    .filter((s) => s && typeof s.key === 'string' && typeof s.doc === 'string' && /^fairPlay-[^/]+$/.test(s.doc as string))
    .map((s) => ({ key: s.key as string, label: str(s.label, s.key as string), doc: s.doc as string }));
  const names = d.names && typeof d.names === 'object' ? Object.fromEntries(Object.entries(d.names).filter(([, v]) => typeof v === 'string')) : {};
  const band = Array.isArray(d.band)
    ? (d.band as Record<string, unknown>[]).filter((b) => b && typeof b.match === 'number' && typeof b.choice === 'number').map((b) => ({ nodes: num(b.nodes, 0), match: b.match as number, choice: b.choice as number }))
    : [];
  return { at: d.at, engine: str(d.engine, 'Stockfish'), nodes: num(d.nodes, 0), fromMove: num(d.fromMove, 11), names: names as Record<string, string>, band, seasons };
}

// The JSON of a season's document, read defensively: a game without its fields is left out
export function parseSeasonGames(data: unknown): EngineMatchGame[] {
  let list: unknown;
  try {
    list = typeof data === 'string' ? JSON.parse(data) : data;
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  return list.filter(
    (g): g is EngineMatchGame =>
      !!g && typeof g.id === 'string' && typeof g.white === 'string' && typeof g.black === 'string' && typeof g.m === 'string' && typeof g.at === 'number'
  );
}
