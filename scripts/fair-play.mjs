// Fair-play check for the organizer: how close each player's moves are to Stockfish's, game by game.
// Private and offline: it reads the public data (Firestore) and the games' moves from Lichess, and
// writes a report for the organizer only. Nothing is saved on Firestore or shown on the site.
// The numbers are hints, never proof: few games, correspondence play (where the Lichess opening
// explorer may be allowed) and a player who improves fast can all move them.
// Needs Stockfish: STOCKFISH names the binary, as for scripts/analyse-games.mjs (the site's analysis
// uses the official Stockfish 19 build, see .github/workflows/sync-results.yml).
// Usage: node scripts/fair-play.mjs [--nodes 800000] [--workers 4] [--from-move 11] [--out fair-play]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Chess } from 'chess.js';
import { startEngine } from './analyse-games.mjs';
import { plain } from './backup.mjs';
import { winPercent } from './analysis.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const TOURNAMENT_DOC_ID = 'scacchi-and-chill-official';

function option(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const NODES = Number(option('nodes', 800000));
const WORKERS = Number(option('workers', Math.max(1, os.cpus().length)));
// Moves before this one (for each side) are left out: the opening, where the Lichess explorer and
// memory explain good moves as well as an engine
const FROM_MOVE = Number(option('from-move', 11));
const OUT = path.resolve(option('out', path.join(ROOT, 'fair-play')));
// A position is "in play" while the mover's chances are between these: decided positions say little
const IN_PLAY = [18, 82];
// A position has an only move when the best is this much better (winning chances) than the second
const ONLY_MOVE_GAP = 15;
const MISTAKE = 10;
const BLUNDER = 20;

// ---------- data ----------

const fieldsOf = (f = {}) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, plain(v)]));

async function firestore() {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase-applet-config.json'), 'utf8'));
  const base =
    `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/` +
    `${encodeURIComponent(cfg.firestoreDatabaseId || '(default)')}/documents/tournaments/${TOURNAMENT_DOC_ID}`;
  const doc = await (await fetch(`${base}?key=${cfg.apiKey}`)).json();
  const list = async (collectionId) => {
    const res = await fetch(`${base}:runQuery?key=${cfg.apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ structuredQuery: { from: [{ collectionId }] } }),
    });
    if (!res.ok) throw new Error(`Firestore: HTTP ${res.status} leggendo ${collectionId}`);
    return (await res.json()).filter((r) => r.document).map((r) => fieldsOf(r.document.fields));
  };
  return { tournament: fieldsOf(doc.fields), games: await list('games'), seasons: await list('seasons') };
}

const idFromUrl = (url) => String(url || '').match(/lichess\.org\/([A-Za-z0-9]{8})/)?.[1];

// Every game of the tournament: id, season label, round
function tournamentGames({ tournament, games, seasons }) {
  const out = new Map();
  for (const s of seasons) {
    for (const g of s.games || []) if (g.id) out.set(g.id, { id: g.id, season: s.title || s.id, round: g.round });
  }
  for (const g of games) {
    const id = idFromUrl(g.url) || g.lichess?.id;
    if (id && !g.decision) out.set(id, { id, season: tournament.season || 'Stagione in corso', round: g.round });
  }
  return [...out.values()];
}

function names({ tournament, seasons }) {
  const n = {};
  for (const s of seasons) {
    for (const p of s.standings || []) if (p.handle && p.name) n[p.handle.toLowerCase()] = p.name;
    for (const d of s.departures || []) if (d.handle && d.name) n[d.handle.toLowerCase()] = d.name;
  }
  for (const p of tournament.players || []) if (p.handle && p.name) n[p.handle.toLowerCase()] = p.name;
  return n;
}

// The games' moves and players as Lichess has them (the real accounts that played each game)
async function lichessGames(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 300) {
    const res = await fetch('https://lichess.org/api/games/export/_ids?moves=true&opening=true&clocks=false&evals=false', {
      method: 'POST',
      headers: { Accept: 'application/x-ndjson', 'Content-Type': 'text/plain' },
      body: ids.slice(i, i + 300).join(','),
    });
    if (!res.ok) throw new Error(`Lichess: HTTP ${res.status}`);
    for (const line of (await res.text()).split('\n')) if (line.trim()) out.push(JSON.parse(line));
  }
  return out;
}

// ---------- engine ----------

const MULTI_PV = 3;

// The engine's best lines in a position, scores from the side to move
function parseLines(out) {
  const lines = {};
  for (const l of out) {
    const m = l.match(/^info .*\bmultipv (\d+) .*\bscore (cp|mate) (-?\d+).*? pv (\S+)/);
    if (m) lines[m[1]] = { uci: m[4], score: m[2] === 'cp' ? { cp: Number(m[3]) } : { mate: Number(m[3]) } };
  }
  return Object.keys(lines)
    .sort((a, b) => a - b)
    .map((k) => lines[k]);
}

// Every position of a game searched; cached on disk, so a new run only searches the new moves
async function searchGame(e, game, cacheDir) {
  const file = path.join(cacheDir, `${game.id}.json`);
  const moves = game.moves.trim().split(/\s+/);
  let cached = null;
  try {
    cached = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {}
  // A search made with another engine or depth is done again
  if (cached?.nodes !== NODES || cached?.engine !== e.name) cached = null;
  const positions = cached?.positions ?? [];
  const chess = new Chess();
  for (let i = 0; i <= moves.length; i++) {
    if (i > 0) chess.move(moves[i - 1]);
    if (positions[i] && cached?.moves?.[i - 1] === moves[i - 1]) continue;
    positions.length = i;
    if (chess.isGameOver()) {
      positions[i] = { end: chess.isCheckmate() ? 'mate' : 'draw' };
      continue;
    }
    e.send(`position fen ${chess.fen()}`);
    const out = await e.ask(`go nodes ${NODES}`, (l) => l.startsWith('bestmove'));
    positions[i] = { lines: parseLines(out), legal: chess.moves().length };
  }
  fs.writeFileSync(file, JSON.stringify({ id: game.id, engine: e.name, nodes: NODES, moves, positions }));
  return positions;
}

// ---------- metrics ----------

const toCp = (s) => (s.mate !== undefined ? (s.mate > 0 ? 1000 : -1000) : Math.max(-1000, Math.min(1000, s.cp)));
const neg = (s) => (s.mate !== undefined ? { mate: -s.mate } : { cp: -s.cp });
// Lichess' accuracy of a move from the winning chances it lost
const accuracy = (loss) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));

// The moves of one side, with what the engine thought of them
function movesOf(game, positions) {
  const moves = game.moves.trim().split(/\s+/);
  const chess = new Chess();
  const out = [];
  for (let i = 0; i < moves.length; i++) {
    const before = positions[i];
    const after = positions[i + 1];
    const move = chess.move(moves[i]);
    const uci = move.from + move.to + (move.promotion || '');
    if (!before?.lines?.length || !after) continue;
    const best = before.lines[0].score;
    const afterScore = after.end === 'mate' ? { mate: 1 } : after.end === 'draw' ? { cp: 0 } : after.lines?.[0] ? neg(after.lines[0].score) : null;
    if (!afterScore) continue;
    const wpBefore = winPercent(best);
    const wpAfter = winPercent(afterScore);
    const loss = Math.max(0, wpBefore - wpAfter);
    const second = before.lines[1] ? winPercent(before.lines[1].score) : null;
    out.push({
      ply: i + 1,
      color: i % 2 === 0 ? 'white' : 'black',
      san: moves[i],
      moveNumber: Math.floor(i / 2) + 1,
      top1: before.lines[0].uci === uci,
      top3: before.lines.some((l) => l.uci === uci),
      cpLoss: Math.max(0, toCp(best) - toCp(afterScore)),
      loss,
      accuracy: accuracy(loss),
      inPlay: wpBefore >= IN_PLAY[0] && wpBefore <= IN_PLAY[1],
      forced: before.legal === 1,
      onlyMove: second !== null && wpBefore - second >= ONLY_MOVE_GAP && wpBefore >= IN_PLAY[0],
    });
  }
  return out;
}

function summary(moves) {
  const counted = moves.filter((m) => m.moveNumber >= FROM_MOVE && !m.forced);
  const play = counted.filter((m) => m.inPlay);
  const only = counted.filter((m) => m.onlyMove);
  const pct = (a, b) => (b ? (100 * a) / b : NaN);
  const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN);
  return {
    moves: counted.length,
    inPlay: play.length,
    top1: pct(play.filter((m) => m.top1).length, play.length),
    top3: pct(play.filter((m) => m.top3).length, play.length),
    acpl: mean(play.map((m) => m.cpLoss)),
    accuracy: mean(play.map((m) => m.accuracy)),
    mistakes: pct(counted.filter((m) => m.loss >= MISTAKE).length, counted.length),
    blunders: counted.filter((m) => m.loss >= BLUNDER).length,
    onlyFound: only.filter((m) => m.loss < 3).length,
    onlyTotal: only.length,
  };
}

// ---------- report ----------

const f0 = (x) => (Number.isFinite(x) ? x.toFixed(0) : '–');
const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '–');
const row = (cells) => `| ${cells.join(' | ')} |`;
const HEAD = ['Mosse', 'In gioco', 'Come il motore', 'Tra le prime 3', 'Perdita media (cp)', 'Precisione', 'Errori %', 'Svarioni', 'Mosse uniche trovate'];
const cells = (s) => [s.moves, s.inPlay, `${f0(s.top1)}%`, `${f0(s.top3)}%`, f0(s.acpl), f0(s.accuracy), f1(s.mistakes), s.blunders, `${s.onlyFound}/${s.onlyTotal}`];
const date = (ms) => new Date(ms).toISOString().slice(0, 10);
const result = (g, color) => (g.winner ? (g.winner === color ? 'vinta' : 'persa') : ['draw', 'stalemate'].includes(g.status) ? 'patta' : g.status === 'started' ? 'in corso' : g.status);

function report(entries, nameOf, engineName) {
  const players = new Map();
  for (const e of entries) {
    for (const color of ['white', 'black']) {
      const handle = e.game.players[color].user?.id;
      if (!handle) continue;
      if (!players.has(handle)) players.set(handle, []);
      players.get(handle).push({ ...e, color, moves: e.moves.filter((m) => m.color === color) });
    }
  }
  const label = (h) => (nameOf[h] ? `${nameOf[h]} (${h})` : h);
  const L = [];
  L.push('# Controllo fair play (privato)', '');
  L.push(`${engineName}, ${NODES.toLocaleString('it-IT')} nodi a posizione. Contano le mosse dalla ${FROM_MOVE}ª in poi, non forzate.`);
  L.push(`«In gioco»: posizioni in cui chi muove ha tra il ${IN_PLAY[0]}% e l'${IN_PLAY[1]}% di possibilità (né vinte né perse); «Come il motore», «Tra le prime 3», perdita media e precisione contano solo quelle.`);
  L.push(`«Mosse uniche»: posizioni in cui la mossa migliore vale almeno ${ONLY_MOVE_GAP} punti di possibilità più della seconda; trovata = giocata quella o una che perde meno di 3 punti.`);
  L.push(`Errori: mosse che perdono almeno ${MISTAKE} punti di possibilità; svarioni almeno ${BLUNDER}.`);
  L.push('', 'Sono indizi, non prove: poche partite, corrispondenza (explorer delle aperture) e chi migliora davvero li muovono.', '');

  L.push('## Tutte le partite', '', row(['Giocatore', 'Partite', ...HEAD]), row(Array(HEAD.length + 2).fill('---')));
  const totals = [...players].map(([h, gs]) => [h, gs, summary(gs.flatMap((g) => g.moves))]).sort((a, b) => b[2].top1 - a[2].top1);
  for (const [h, gs, s] of totals) L.push(row([label(h), gs.length, ...cells(s)]));

  const seasons = [...new Set(entries.map((e) => e.season))];
  for (const season of seasons) {
    L.push('', `## ${season}`, '', row(['Giocatore', 'Partite', ...HEAD]), row(Array(HEAD.length + 2).fill('---')));
    const rows = [...players]
      .map(([h, gs]) => [h, gs.filter((g) => g.season === season)])
      .filter(([, gs]) => gs.length)
      .map(([h, gs]) => [h, gs, summary(gs.flatMap((g) => g.moves))])
      .sort((a, b) => b[2].top1 - a[2].top1);
    for (const [h, gs, s] of rows) L.push(row([label(h), gs.length, ...cells(s)]));
  }

  L.push('', '## Partita per partita', '');
  for (const [h, gs] of [...players].sort((a, b) => label(a[0]).localeCompare(label(b[0])))) {
    L.push(`### ${label(h)}`, '', row(['Data', 'Stagione', 'Colore', 'Avversario', 'Esito', ...HEAD, 'Partita']), row(Array(HEAD.length + 6).fill('---')));
    for (const g of [...gs].sort((a, b) => a.game.createdAt - b.game.createdAt)) {
      const opp = g.game.players[g.color === 'white' ? 'black' : 'white'].user?.id;
      L.push(row([date(g.game.createdAt), g.season, g.color === 'white' ? 'bianco' : 'nero', label(opp), result(g.game, g.color), ...cells(summary(g.moves)), `https://lichess.org/${g.game.id}`]));
    }
    L.push('');
  }
  return L.join('\n');
}

// ---------- main ----------

async function main() {
  fs.mkdirSync(path.join(OUT, 'cache'), { recursive: true });
  console.log('Leggo il torneo da Firestore…');
  const data = await firestore();
  const list = tournamentGames(data);
  const seasonOf = new Map(list.map((g) => [g.id, g.season]));
  console.log(`${list.length} partite; leggo le mosse da Lichess…`);
  const games = (await lichessGames(list.map((g) => g.id))).filter((g) => g.variant === 'standard' && g.moves && g.moves.split(' ').length >= 10);
  const positions = games.reduce((s, g) => s + g.moves.split(' ').length + 1, 0);
  console.log(`${games.length} partite da analizzare, ${positions} posizioni, ${WORKERS} motori.`);

  const queue = [...games];
  const results = new Map();
  let engineName = 'Stockfish';
  let done = 0;
  const started = Date.now();
  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      const e = await startEngine();
      engineName = e.name;
      e.send(`setoption name MultiPV value ${MULTI_PV}`);
      await e.ask('isready', (l) => l === 'readyok');
      try {
        for (let g = queue.shift(); g; g = queue.shift()) {
          results.set(g.id, await searchGame(e, g, path.join(OUT, 'cache')));
          done++;
          console.log(`${done}/${games.length} ${g.id} (${Math.round((Date.now() - started) / 1000)} s)`);
        }
      } finally {
        e.quit();
      }
    }),
  );

  const entries = games.map((g) => ({ game: g, season: seasonOf.get(g.id), moves: movesOf(g, results.get(g.id)) }));
  const md = report(entries, names(data), engineName);
  fs.writeFileSync(path.join(OUT, 'report.md'), md);
  fs.writeFileSync(
    path.join(OUT, 'moves.json'),
    JSON.stringify(entries.map((e) => ({ id: e.game.id, season: e.season, white: e.game.players.white.user?.id, black: e.game.players.black.user?.id, moves: e.moves }))),
  );
  console.log(`\nReport: ${path.join(OUT, 'report.md')}`);
}

await main();
