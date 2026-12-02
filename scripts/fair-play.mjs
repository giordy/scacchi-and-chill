// Fair-play check (GitHub Action "Controllo fair play", started by hand): how close each player's
// moves are to Stockfish's, game by game, in every season. The organizer area shows it
// (src/lib/engineMatch.ts, Giocatori -> Controllo fair play); nothing reaches the public site.
// It reads the games from Firestore (public) and their moves from Lichess, with the accounts that
// really played them, searches every position and saves the result in the private documents
// tournaments/<id>/private/fairPlay (the index) and private/fairPlay-<season> (the games).
// The repository is public, and so are the Action's logs: the script prints counts only, never a
// name, a game or a number about a player.
// Hints, never proof: few games, and a player who improves fast, move these numbers too.
// Needs Stockfish: STOCKFISH names the binary, as for scripts/analyse-games.mjs (the Action installs
// the official Stockfish 19 build). Saving needs the secret FIREBASE_SERVICE_ACCOUNT.
// Usage: node scripts/fair-play.mjs [--save] [--nodes 800000] [--workers 4] [--cache fair-play/cache]
//        without --save the result goes to fair-play/fair-play.json
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { startEngine } from './analyse-games.mjs';
import { winPercent } from './analysis.mjs';
import { plain } from './backup.mjs';
import { accessToken, gameIdOf, patchFields } from './sync-results.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const TOURNAMENT_DOC_ID = 'scacchi-and-chill-official';

function option(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const NODES = Number(option('nodes', 800000));
const WORKERS = Number(option('workers', Math.max(1, os.cpus().length)));
const CACHE = path.resolve(option('cache', path.join(ROOT, 'fair-play', 'cache')));
// Moves before this one (for each side) are the opening: memory, study and the opening explorer
// explain good moves there as well as an engine
export const FROM_MOVE = 11;
// A position is "in play" while the mover's chances are between these: decided positions say little
export const IN_PLAY = [18, 82];
// A real choice: the second best move within this many points of chances of the first
export const CHOICE_GAP = 5;
const MULTI_PV = 3;
// The quicker searches that say what a player always following an engine would score against ours
export const BAND_NODES = [50000, 300000];
// A move is "not obvious" when a quick search (the first of these) prefers another one: finding the
// reference move there takes seeing further
const QUICK_NODES = BAND_NODES[0];
// A Firestore document holds at most 1 MiB
const MAX_DOC = 900000;

// ---------- data ----------

const fieldsOf = (f = {}) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, plain(v)]));

async function firestore(base, key) {
  const res = await fetch(`${base}?key=${key}`);
  if (!res.ok) throw new Error(`Firestore: HTTP ${res.status} leggendo il torneo`);
  const doc = await res.json();
  const list = async (collectionId) => {
    const res = await fetch(`${base}:runQuery?key=${key}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ structuredQuery: { from: [{ collectionId }] } }),
    });
    if (!res.ok) throw new Error(`Firestore: HTTP ${res.status} leggendo ${collectionId}`);
    return (await res.json()).filter((r) => r.document).map((r) => ({ docId: r.document.name.split('/').pop(), ...fieldsOf(r.document.fields) }));
  };
  return { tournament: fieldsOf(doc.fields), games: await list('games'), seasons: await list('seasons') };
}

// Statuses of an archived game whose result the board did not decide (lib/seasons.ts archivedGames)
const NOT_ON_THE_BOARD = new Set(['decided', 'doubleLoss', 'forfeit']);

// Every game of the tournament: Lichess id and season (key of its document, label). Games decided by
// the organizer are left out (a decision on the current season's game, a status on an archived one):
// their moves are not what decided them
export function tournamentGames({ tournament, games, seasons }) {
  const out = new Map();
  for (const s of seasons) {
    const season = { key: s.docId, label: s.season || s.title || s.docId };
    for (const g of s.games || []) if (g.id && !g.decision && !NOT_ON_THE_BOARD.has(g.status)) out.set(g.id, { id: g.id, ...season });
  }
  const current = { key: 'current', label: tournament.season || 'Stagione in corso' };
  for (const g of games) {
    const id = gameIdOf(g.url) || g.lichess?.id;
    if (id && !g.decision) out.set(id, { id, ...current });
  }
  return [...out.values()];
}

export function namesOf({ tournament, seasons }) {
  const n = {};
  for (const s of seasons) {
    for (const p of s.standings || []) if (p.handle && p.name) n[p.handle.toLowerCase()] = p.name;
    for (const d of s.departures || []) {
      if (d.handle && d.name) n[d.handle.toLowerCase()] = d.name;
      if (d.replacedBy?.handle && d.replacedBy?.name) n[d.replacedBy.handle.toLowerCase()] = d.replacedBy.name;
    }
  }
  for (const p of tournament.players || []) if (p.handle && p.name) n[p.handle.toLowerCase()] = p.name;
  return n;
}

// The games' moves and players as Lichess has them (the real accounts that played each game)
async function lichessGames(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 300) {
    const res = await fetch('https://lichess.org/api/games/export/_ids?moves=true&clocks=false&evals=false&opening=false', {
      method: 'POST',
      headers: { Accept: 'application/x-ndjson', 'Content-Type': 'text/plain' },
      body: ids.slice(i, i + 300).join(','),
      signal: AbortSignal.timeout(120000),
    });
    if (!res.ok) throw new Error(`Lichess: HTTP ${res.status}`);
    for (const line of (await res.text()).split('\n')) if (line.trim()) out.push(JSON.parse(line));
  }
  return out;
}

// A game worth analysing: standard chess, at least 10 plies, and finished. Never a game still open:
// the engine's view of it (a move it would play, a mistake of the opponent) would help whoever reads
// it, during the game, and nothing of it is saved
export const isAnalysable = (g) =>
  g.variant === 'standard' &&
  !['created', 'started', 'aborted', 'noStart'].includes(g.status) &&
  Boolean(g.moves) &&
  g.moves.trim().split(/\s+/).length >= 10 &&
  legalMoves(g.moves);

// Moves chess.js can play from the start: a game that does not replay (a variant mislabelled, a
// broken export) is left out instead of stopping the whole run
export function legalMoves(moves) {
  const chess = new Chess();
  try {
    for (const san of moves.trim().split(/\s+/)) chess.move(san);
    return true;
  } catch {
    return false;
  }
}

// ---------- engine ----------

// The engine's best lines in a position, scores from the side to move
export function parseLines(out) {
  const lines = {};
  for (const l of out) {
    const m = l.match(/^info .*\bmultipv (\d+) .*\bscore (cp|mate) (-?\d+).*? pv (\S+)/);
    if (m) lines[m[1]] = { uci: m[4], score: m[2] === 'cp' ? { cp: Number(m[3]) } : { mate: Number(m[3]) } };
  }
  return Object.keys(lines)
    .sort((a, b) => a - b)
    .map((k) => lines[k]);
}

const readCache = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

// Every position of a game searched; cached on disk, so a new run only searches the new moves. A
// search made with another engine or depth is done again
export async function searchGame(e, game, cacheDir = CACHE, nodes = NODES) {
  const file = path.join(cacheDir, `${game.id}.json`);
  const moves = game.moves.trim().split(/\s+/);
  let cached = readCache(file);
  if (cached?.nodes !== nodes || cached?.engine !== e.name) cached = null;
  const positions = cached?.positions ?? [];
  const chess = new Chess();
  for (let i = 0; i <= moves.length; i++) {
    if (i > 0) chess.move(moves[i - 1]);
    if (positions[i] && (i === 0 || cached?.moves?.[i - 1] === moves[i - 1])) continue;
    positions.length = i;
    if (chess.isGameOver()) {
      positions[i] = { end: chess.isCheckmate() ? 'mate' : 'draw' };
      continue;
    }
    e.send(`position fen ${chess.fen()}`);
    const out = await e.ask(`go nodes ${nodes}`, (l) => l.startsWith('bestmove'));
    positions[i] = { lines: parseLines(out), legal: chess.moves().length };
  }
  const alt = cached?.moves?.join(' ') === moves.join(' ') ? cached.alt ?? {} : {};
  fs.writeFileSync(file, JSON.stringify({ id: game.id, engine: e.name, nodes, moves, positions, alt }));
  return { positions, alt };
}

// The quicker searches of the positions that count, for the band: cached like the others (after
// searchGame, which keeps them while the moves and the engine stay the same)
export async function quickSearches(e, game, plies, cacheDir = CACHE) {
  const file = path.join(cacheDir, `${game.id}.json`);
  const cached = readCache(file) ?? {};
  const alt = cached.alt ?? {};
  const fens = new Map();
  const chess = new Chess();
  game.moves
    .trim()
    .split(/\s+/)
    .forEach((san, i) => {
      if (plies.has(i + 1)) fens.set(i + 1, chess.fen());
      chess.move(san);
    });
  for (const nodes of BAND_NODES) {
    const done = (alt[nodes] ??= {});
    for (const [ply, fen] of fens) {
      if (done[ply]) continue;
      e.send(`position fen ${fen}`);
      const out = await e.ask(`go nodes ${nodes}`, (l) => l.startsWith('bestmove'));
      const best = out[out.length - 1]?.split(' ')[1];
      if (best && best !== '(none)') done[ply] = best;
    }
  }
  fs.writeFileSync(file, JSON.stringify({ ...cached, alt }));
  return alt;
}

// ---------- the moves ----------

const toCp = (s) => (s.mate !== undefined ? (s.mate > 0 ? 1000 : -1000) : Math.max(-1000, Math.min(1000, s.cp)));
const neg = (s) => (s.mate !== undefined ? { mate: -s.mate } : { cp: -s.cp });

// Every move of a game with what the engine thought of it (positions: the searches of the positions
// before each move, and of the last one)
export function movesOf(moves, positions) {
  const chess = new Chess();
  const out = [];
  for (let i = 0; i < moves.length; i++) {
    const before = positions[i];
    const after = positions[i + 1];
    const legal = chess.moves({ verbose: true });
    const bestUci = before?.lines?.[0]?.uci;
    const best = legal.find((m) => m.from + m.to + (m.promotion || '') === bestUci)?.san;
    const move = chess.move(moves[i]);
    const uci = move.from + move.to + (move.promotion || '');
    const record = { ply: i + 1, moveNumber: Math.floor(i / 2) + 1, san: moves[i], uci, best };
    const afterScore = !after
      ? null
      : after.end === 'mate'
        ? { mate: 1 }
        : after.end === 'draw'
          ? { cp: 0 }
          : after.lines?.[0]
            ? neg(after.lines[0].score)
            : null;
    if (!before?.lines?.length || !afterScore) {
      out.push(record);
      continue;
    }
    const lines = before.lines;
    const wpBefore = winPercent(lines[0].score);
    const second = lines[1] ? winPercent(lines[1].score) : null;
    out.push({
      ...record,
      analysed: true,
      top1: lines[0].uci === uci,
      top3: lines.some((l) => l.uci === uci),
      inPlay: wpBefore >= IN_PLAY[0] && wpBefore <= IN_PLAY[1],
      forced: legal.length === 1,
      choice: second !== null && wpBefore - second <= CHOICE_GAP,
      cpLoss: Math.max(0, toCp(lines[0].score) - toCp(afterScore)),
      loss: Math.max(0, wpBefore - winPercent(afterScore)),
    });
  }
  return out;
}

// One token per move, decoded by src/lib/engineMatch.ts decodeMoves: "san/best/flags/cpLoss/loss"
// (flags: t first choice, 3 top three, p in play, f forced, c real choice, o not obvious)
export function encodeMoves(records) {
  return records
    .map((r) => {
      if (!r.analysed) return `${r.san}////`;
      const flags =
        (r.top1 ? 't' : '') + (r.top3 ? '3' : '') + (r.inPlay ? 'p' : '') + (r.forced ? 'f' : '') + (r.choice ? 'c' : '') + (r.nonObvious ? 'o' : '');
      return `${r.san}/${r.best ?? ''}/${flags}/${Math.round(r.cpLoss)}/${Math.round(r.loss)}`;
    })
    .join(' ');
}

// The positions that count: in play, not forced, from FROM_MOVE on
export const counts = (r) => r.analysed && r.inPlay && !r.forced && r.moveNumber >= FROM_MOVE;

// Marks the moves that count whose position was not obvious: the quick search chose another move
// than the reference one (a position without a quick search stays unmarked)
export function markNonObvious(records, alt) {
  for (const r of records) {
    const quick = alt?.[QUICK_NODES]?.[r.ply];
    if (counts(r) && quick && r.bestUci) r.nonObvious = quick !== r.bestUci;
  }
  return records;
}

// What a player always following each quicker search would score against the reference
export function bandOf(entries) {
  return BAND_NODES.map((nodes) => {
    let n = 0;
    let match = 0;
    let nc = 0;
    let choice = 0;
    for (const { records, alt } of entries) {
      for (const r of records.filter(counts)) {
        const quick = alt?.[nodes]?.[r.ply];
        if (!quick) continue;
        const same = quick === r.bestUci;
        n++;
        match += same ? 1 : 0;
        if (r.choice) {
          nc++;
          choice += same ? 1 : 0;
        }
      }
    }
    return { nodes, match: n ? Math.round((100 * match) / n) : 0, choice: nc ? Math.round((100 * choice) / nc) : 0 };
  });
}

// ---------- main ----------

async function pool(items, work) {
  const queue = [...items];
  let done = 0;
  await Promise.all(
    Array.from({ length: Math.min(WORKERS, items.length) }, async () => {
      const e = await startEngine();
      try {
        for (let it = queue.shift(); it; it = queue.shift()) {
          await work(e, it);
          done++;
          if (done % 10 === 0 || done === items.length) console.log(`${done}/${items.length}`);
        }
      } finally {
        e.quit();
      }
    })
  );
}

async function main() {
  const save = process.argv.includes('--save');
  const secret = process.env.FIREBASE_SERVICE_ACCOUNT?.trim();
  if (save && !secret) {
    console.log('Manca il secret FIREBASE_SERVICE_ACCOUNT: nessun controllo (vedi il README).');
    return;
  }
  fs.mkdirSync(CACHE, { recursive: true });
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase-applet-config.json'), 'utf8'));
  const base =
    `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/` +
    `${encodeURIComponent(cfg.firestoreDatabaseId || '(default)')}/documents/tournaments/${TOURNAMENT_DOC_ID}`;
  const data = await firestore(base, cfg.apiKey);
  const list = tournamentGames(data);
  const seasonOf = new Map(list.map((g) => [g.id, g]));
  const exported = await lichessGames(list.map((g) => g.id));
  const games = exported.filter(isAnalysable);
  console.log(`Partite da analizzare: ${games.length}.`);
  // Counts only, as everything in these public logs
  const broken = exported.filter((g) => g.variant === 'standard' && g.moves && !legalMoves(g.moves)).length;
  if (broken) console.log(`Partite lasciate fuori perché le mosse non si rigiocano: ${broken}.`);

  // The reference search of every position, then the quicker ones of the positions that count
  const searched = new Map();
  let engineName = 'Stockfish';
  await pool(games, async (e, g) => {
    engineName = e.name;
    e.send(`setoption name MultiPV value ${MULTI_PV}`);
    await e.ask('isready', (l) => l === 'readyok');
    searched.set(g.id, await searchGame(e, g));
  });
  const entries = games.map((g) => {
    const records = movesOf(g.moves.trim().split(/\s+/), searched.get(g.id).positions).map((r, i) => ({
      ...r,
      color: i % 2 === 0 ? 'white' : 'black',
      bestUci: searched.get(g.id).positions[i]?.lines?.[0]?.uci,
    }));
    return { game: g, records };
  });
  console.log('Ricerche brevi, per il confronto con chi segue un motore…');
  await pool(entries, async (e, entry) => {
    e.send('setoption name MultiPV value 1');
    await e.ask('isready', (l) => l === 'readyok');
    entry.alt = await quickSearches(e, entry.game, new Set(entry.records.filter(counts).map((r) => r.ply)));
  });

  // The positions that count where the quick search prefers another move than the reference
  for (const entry of entries) markNonObvious(entry.records, entry.alt);

  // A document per season, and the index
  const bySeason = new Map();
  for (const { game: g, records } of entries) {
    const season = seasonOf.get(g.id);
    if (!bySeason.has(season.key)) bySeason.set(season.key, { label: season.label, games: [] });
    bySeason.get(season.key).games.push({
      id: g.id,
      season: season.label,
      at: g.createdAt,
      end: g.lastMoveAt,
      status: g.status,
      ...(g.winner ? { winner: g.winner } : {}),
      white: g.players.white.user?.id ?? '',
      black: g.players.black.user?.id ?? '',
      finished: true,
      m: encodeMoves(records),
    });
  }
  const seasons = [...bySeason].map(([key, s]) => ({ key, label: s.label, doc: `fairPlay-${key}`, data: JSON.stringify(s.games) }));
  for (const s of seasons) if (Buffer.byteLength(s.data) > MAX_DOC) throw new Error(`I dati di una stagione superano ${MAX_DOC} byte: troppo per un documento.`);
  const index = {
    at: new Date().toISOString(),
    engine: engineName,
    nodes: NODES,
    fromMove: FROM_MOVE,
    names: namesOf(data),
    band: bandOf(entries),
    seasons: seasons.map(({ key, label, doc }) => ({ key, label, doc })),
  };

  if (!save) {
    const out = path.join(ROOT, 'fair-play', 'fair-play.json');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify({ index, seasons: Object.fromEntries(seasons.map((s) => [s.doc, JSON.parse(s.data)])) }));
    console.log(`Risultato in ${out}.`);
    return;
  }
  const token = await accessToken(JSON.parse(secret));
  // The seasons first: the index never points to a document not written yet
  for (const s of seasons) await patchFields(base, token, `private/${s.doc}`, { data: s.data, at: index.at });
  await patchFields(base, token, 'private/fairPlay', index);
  console.log(`Salvato: ${seasons.length} stagioni.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
