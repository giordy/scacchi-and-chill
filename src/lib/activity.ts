// Cronaca: what happened in the tournament, as a list of events in the order they happened. Everything
// is read from the data the site already has (games, their Lichess states, withdrawals, archived
// seasons): nothing is stored for it. Ongoing games give no event, Lichess hides their last moves.
import { HistoryGame, LichessExportGame, MasterAnecdote, Player, ScheduledMatch, SeasonArchive, Withdrawal, GameResult } from '../types';
import { byRound, isVoid, movesText, startedAt, stateOf } from './games';
import { leadersOf, pointsText, scoredResult, pointsOf, scoreFor } from './standings';
import {
  boardCalendar,
  CURRENT,
  currentSeason,
  decidedAtTable,
  EloReport,
  eloSeasonFromCurrent,
  gameKey,
  playersOnBoard,
  pronosticoPoints,
  roundHalf,
  seasonForecast,
} from './tournamentElo';
import { PILLSBURY_EMOJI, PILLSBURY_ID, pillsburyRace, pillsburyWinners, raceCalendar } from './pillsbury';
import { upsetFrom, upsetOf } from './upset';
import { masterSurname, openingFamily, playsFamily, scudettoTitle } from './masterOpening';
import { HOW_DRAW, HOW_WIN, extractGameId } from './utils';
import { isReturnLeg, returnLegStart } from './legs';
import { computeSeasonProgress } from './progress';
import { withScheduledGames } from './publicGames';
import { summitGames, summitKey } from './summit';
import { titleRace } from './titleRace';
import type { PledgeStatus } from './pledges';
import { outForFairPlay, scudettoContenders } from './fairPlay';
import { anecdoteForRound } from './masterAnecdotes';
import { publicViewHref } from './routes';

// A piece of an event's sentence: plain text, or a player (shown as a link to their page)
export type ActivityPart = string | { handle: string };

export type ActivityKind =
  | 'season' // the first round starts
  | 'round' // a round starts
  | 'anecdote' // the anecdote of the master of the round
  | 'withdrawal'
  | 'result'
  | 'firstWin' // a first win of the season after games without one, or the first in the tournament
  | 'streak' // a third win in a row, or more
  | 'leader' // someone goes alone at the top
  | 'champion' // nobody can reach the leader any more
  | 'roundEnd' // the last game of a round is over
  | 'objective' // someone reaches their objective of the season (see lib/pillsbury.ts)
  | 'end' // the last game of the season is over
  | 'pillsbury' // who wins the Trofeo Pillsbury, with the end of the season
  | 'pledge' // someone accepts the rules of the season (lib/pledges.ts)
  | 'pledges'; // everyone did

export interface ActivityEvent {
  key: string; // stable, for React
  kind: ActivityKind;
  at: number; // ms
  emoji: string;
  parts: ActivityPart[];
  detail?: string; // a second, smaller line
  tags?: ActivityTag[]; // "Colpaccio", "L'apertura di Capablanca"
  gameId?: string; // Lichess id, for a link to the game
  link?: { href: string; label: string }; // a page of the site
  score?: string; // a result: "1 – 0", "0 – 1", "½ – ½"
}

// A tag on a game, with the same icon it has in the Partite tab
export interface ActivityTag {
  icon: string;
  label: string;
}

type Result = GameResult;

// A scored game as the cronaca needs it, from the current season or an archive
interface ScoredGame {
  key: string;
  round: string;
  white: string; // as the standings count it (a substitute takes over the games of who left)
  black: string;
  boardWhite: string; // who actually sat at the board
  boardBlack: string;
  result: Result;
  status?: string;
  plies?: number;
  opening?: string;
  at: number;
  id?: string;
  upset: boolean;
  master: boolean;
  summit?: boolean; // scontro al vertice (see lib/summit.ts)
  // Counts for the standings but has no event of its own, nor a first win or a streak: the games decided
  // at the table, forfeits after a withdrawal and games closed for cheating (the rules ask not to point
  // at anyone on the site)
  silent?: boolean;
}

const lower = (h: string) => h.toLowerCase();

function resultParts(g: ScoredGame): ActivityPart[] {
  if (g.result === '½-½') {
    const how = HOW_DRAW[g.status ?? ''];
    return [{ handle: g.boardWhite }, ' e ', { handle: g.boardBlack }, ` fanno patta${how ? ` ${how}` : ''}`];
  }
  const [winner, loser] = g.result === '1-0' ? [g.boardWhite, g.boardBlack] : [g.boardBlack, g.boardWhite];
  const how = g.status === 'cheat' ? 'a tavolino' : HOW_WIN[g.status ?? ''];
  return [{ handle: winner }, ' batte ', { handle: loser }, how ? ` ${how}` : ''];
}

// "Turno 3 · 34 mosse · Italian Game"
const gameDetail = (g: ScoredGame) =>
  [g.round && /\d/.test(g.round) ? `Turno ${g.round}` : '', g.plies ? movesText(Math.ceil(g.plies / 2)) : '', g.opening ?? '']
    .filter(Boolean)
    .join(' · ');

// A win in a row worth telling, from the third (as the record in the Albo)
const MIN_STREAK = 3;
const ORDINALS = ['', 'prima', 'seconda', 'terza', 'quarta', 'quinta', 'sesta', 'settima', 'ottava', 'nona', 'decima'];
const ordinal = (n: number) => ORDINALS[n] ?? `${n}ª`;

// A first win worth telling: the very first in the tournament (from the second season on, for who
// never won before), or the first of the season after at least one game without a win. A win in the
// first game of the season is just a good start: the result says it already.
function firstWinText(gamesPlayed: number, firstEver: boolean): string | undefined {
  if (firstEver) return ' conquista la sua prima vittoria nel torneo';
  return gamesPlayed > 1 ? ' conquista la sua prima vittoria della stagione' : undefined;
}

// The events of the games: one per result; a first win (see firstWinText); one for each win from the
// third in a row; one each time someone goes alone at the top of the standings (points, then
// Sonneborn-Berger, then wins, as the table). A shared first place gives no event; going back alone
// on top after it does only for someone new.
// pastWinners: who won a game in an earlier season, by lower-case handle; undefined when there is no
// earlier season to tell a first win in the tournament from (the first season, or an archive)
function gameEvents(games: ScoredGame[], seasonKey: string, masterLabel: string, pastWinners?: Set<string>): ActivityEvent[] {
  const events: ActivityEvent[] = [];
  const ordered = [...games].sort((a, b) => a.at - b.at || byRound(a.round, b.round));
  const points = new Map<string, number>();
  const won = new Map<string, number>();
  const done: ScoredGame[] = [];
  const shown = new Map<string, string>(); // the handle as written in the games, by lower case
  const runs = new Map<string, number>(); // wins in a row on the board, by lower-case handle
  const played = new Map<string, number>(); // games on the board so far, by lower-case handle
  const hasWon = new Set<string>(); // who already won a game this season
  let leader: string | undefined;
  ordered.forEach((g) => {
    if (!g.silent) {
      const winner = g.result === '1-0' ? g.boardWhite : g.result === '0-1' ? g.boardBlack : undefined;
      [g.boardWhite, g.boardBlack].forEach((h) => {
        const k = lower(h);
        runs.set(k, h === winner ? (runs.get(k) ?? 0) + 1 : 0);
      });
      [g.boardWhite, g.boardBlack].forEach((h) => played.set(lower(h), (played.get(lower(h)) ?? 0) + 1));
      if (winner && !hasWon.has(lower(winner))) {
        hasWon.add(lower(winner));
        const text = firstWinText(played.get(lower(winner))!, pastWinners ? !pastWinners.has(lower(winner)) : false);
        if (text) {
          events.push({ key: `${seasonKey}:f:${g.key}`, kind: 'firstWin', at: g.at, emoji: '🎉', parts: [{ handle: winner }, text] });
        }
      }
      const run = winner ? runs.get(lower(winner))! : 0;
      if (winner && run >= MIN_STREAK) {
        events.push({
          key: `${seasonKey}:v:${g.key}`,
          kind: 'streak',
          at: g.at,
          emoji: '🔥',
          parts: [{ handle: winner }, ` vince la ${ordinal(run)} partita di fila`],
        });
      }
    }
    if (!g.silent) {
      const tags: ActivityTag[] = [
        ...(g.summit ? [{ icon: '🔝', label: 'Scontro al vertice' }] : []),
        ...(g.upset ? [{ icon: '💥', label: 'Colpaccio' }] : []),
        ...(g.master ? [{ icon: '♞', label: masterLabel }] : []),
      ];
      events.push({
        key: `${seasonKey}:r:${g.key}`,
        kind: 'result',
        at: g.at,
        emoji: g.result === '½-½' ? '🤝' : '🏁',
        parts: resultParts(g),
        score: g.result === '1-0' ? '1 – 0' : g.result === '0-1' ? '0 – 1' : '½ – ½',
        detail: gameDetail(g) || undefined,
        ...(tags.length > 0 ? { tags } : {}),
        ...(g.id ? { gameId: g.id } : {}),
      });
    }
    const w = lower(g.white);
    const b = lower(g.black);
    shown.set(w, g.white);
    shown.set(b, g.black);
    const [sw, sbk] = pointsOf(g.result);
    points.set(w, (points.get(w) ?? 0) + sw);
    points.set(b, (points.get(b) ?? 0) + sbk);
    if (sw === 1) won.set(w, (won.get(w) ?? 0) + 1);
    if (sbk === 1) won.set(b, (won.get(b) ?? 0) + 1);
    done.push(g);

    const sb = new Map<string, number>();
    done.forEach((d) => {
      const dw = lower(d.white);
      const db = lower(d.black);
      const [s, t] = pointsOf(d.result);
      sb.set(dw, (sb.get(dw) ?? 0) + s * (points.get(db) ?? 0));
      sb.set(db, (sb.get(db) ?? 0) + t * (points.get(dw) ?? 0));
    });
    const rows = [...points.keys()]
      .map((h) => ({ handle: h, points: points.get(h)!, sb: sb.get(h) ?? 0, won: won.get(h) ?? 0 }))
      .sort((x, y) => y.points - x.points || y.sb - x.sb || y.won - x.won);
    const leaders = leadersOf(rows);
    if (leaders.length !== 1 || leaders[0].handle === leader) return;
    leader = leaders[0].handle;
    events.push({
      key: `${seasonKey}:l:${g.key}`,
      kind: 'leader',
      at: g.at,
      emoji: '📈',
      parts: [{ handle: shown.get(leader) ?? leader }, ' passa in testa alla classifica'],
      detail: `con ${pointsText(leaders[0].points)}`,
    });
  });
  return events;
}

// The champions of a table, everyone sharing the first place, and the trophy they win
// ("Scudetto Capablanca"); the season in the detail
function endParts(standings: { handle: string; points: number; sb: number; won?: number }[], season: string, trophy: string): { parts: ActivityPart[]; detail?: string } | null {
  const leaders = leadersOf(standings);
  if (leaders.length === 0) return null;
  const pts = pointsText(leaders[0].points);
  if (leaders.length === 1) return { parts: [{ handle: leaders[0].handle }, ` vince lo ${trophy}`], detail: `${season}, con ${pts}` };
  const parts: ActivityPart[] = [];
  leaders.forEach((l, i) => {
    if (i > 0) parts.push(i === leaders.length - 1 ? ' e ' : ', ');
    parts.push({ handle: l.handle });
  });
  parts.push(` si dividono lo ${trophy}`);
  return { parts, detail: `${season}, a pari merito con ${pts}` };
}

const masterLabelOf = (masterName: string | undefined) => {
  const surname = masterSurname(masterName);
  return surname ? `L'apertura di ${surname}` : "L'apertura del maestro";
};

export interface CurrentSeasonInput {
  season: string; // "Stagione 2"
  masterName?: string;
  masterOpening?: string;
  players: Player[];
  history: HistoryGame[]; // as the standings see it (withdrawals applied)
  gameStates: Record<string, LichessExportGame>;
  schedule?: ScheduledMatch[];
  withdrawals?: Withdrawal[];
  fairPlayBan?: boolean; // TournamentMeta.fairPlayAwardsBan: who can win no trophy
  pledges?: PledgeStatus; // who accepted the rules of the season
  elo?: EloReport;
  masterAnecdotes?: MasterAnecdote[];
  archives?: SeasonArchive[]; // the earlier seasons: who already won a game in the tournament
}

// Who won at least one game in the archived seasons, by lower-case handle: from the games kept with
// each season, or from its table for the seasons archived without them
export function pastWinnersOf(archives: SeasonArchive[]): Set<string> {
  const out = new Set<string>();
  archives.forEach((a) => {
    if (a.games && a.games.length > 0) {
      a.games.forEach((g) => {
        if (g.result === '1-0') out.add(lower(g.white));
        if (g.result === '0-1') out.add(lower(g.black));
      });
    } else {
      a.standings.forEach((s) => s.won > 0 && out.add(lower(s.handle)));
    }
  });
  return out;
}

// The season being played: its start, the start and the end of each round with the master's
// anecdote, results (summits, colpacci and the master's opening tagged), winning streaks, leaders,
// withdrawals, the campione matematico and, once the last game is over, who won it
export function currentSeasonActivity(input: CurrentSeasonInput): ActivityEvent[] {
  const { season, history, gameStates, withdrawals = [], elo } = input;
  const handles = input.players.map((p) => p.handle);
  const family = openingFamily(input.masterOpening);
  const events: ActivityEvent[] = [];

  // Rounds: when their first game was created on Lichess
  const starts = new Map<string, { at: number; games: number }>();
  history.forEach((g) => {
    if (!extractGameId(g.url)) return;
    const at = startedAt(g, stateOf(g, gameStates));
    const prev = starts.get(g.round);
    const games = (prev?.games ?? 0) + 1;
    const first = typeof at === 'number' && at > 0 && (!prev || !prev.at || at < prev.at) ? at : prev?.at ?? 0;
    starts.set(g.round, { at: first, games });
  });
  const schedule = input.schedule ?? [];
  const returnStart = returnLegStart(schedule.length > 0 ? schedule : history);
  const rounds = [...starts.keys()].filter((r) => starts.get(r)!.at > 0).sort(byRound);
  rounds.forEach((round, i) => {
    const { at, games } = starts.get(round)!;
    const leg = returnStart === undefined ? '' : isReturnLeg(round, returnStart) ? 'ritorno' : 'andata';
    const gamesText = games === 1 ? '1 partita' : `${games} partite`;
    events.push(
      i === 0
        ? {
            key: `${CURRENT}:s`,
            kind: 'season',
            at,
            emoji: '🎬',
            parts: [`Comincia la ${season}`],
            detail: [`Turno ${round}`, gamesText, input.masterName ? `dedicata a ${input.masterName}` : ''].filter(Boolean).join(' · '),
          }
        : {
            key: `${CURRENT}:t:${round}`,
            kind: 'round',
            at,
            emoji: '📣',
            parts: [`Inizia il turno ${round}`],
            detail: [gamesText, leg].filter(Boolean).join(' · '),
          }
    );
    const anecdote = anecdoteForRound(input.masterAnecdotes, round);
    if (anecdote) {
      const about = input.masterName ? `su ${masterSurname(input.masterName)}` : 'sul maestro';
      events.push({
        key: `${CURRENT}:a:${round}`,
        kind: 'anecdote',
        at,
        emoji: '📜',
        parts: [`Nuovo aneddoto ${about}: «${anecdote.anecdote.title.replace(/[*_]/g, '')}»`],
        link: { href: publicViewHref('season'), label: 'Leggi' },
      });
    }
  });

  // Withdrawals, and when the games they gave by forfeit count
  const forfeitAt = new Map<string, number>();
  withdrawals.forEach((w, i) => {
    const at = Date.parse(w.at);
    if (!Number.isFinite(at)) return;
    // A late substitute takes the place's games, the forfeits before it too: those are found under its name
    const sub = withdrawals.slice(i + 1).find((x) => x.late && x.handle === w.handle)?.replacedBy?.handle;
    (w.forfeits ?? []).forEach((f) => {
      forfeitAt.set(`${f.round}|${lower(f.white)}|${lower(f.black)}`, at);
      if (sub) forfeitAt.set(`${f.round}|${lower(f.white === w.handle ? sub : f.white)}|${lower(f.black === w.handle ? sub : f.black)}`, at);
    });
    const parts: ActivityPart[] =
      w.mode === 'replaced' && w.replacedBy
        ? [{ handle: w.replacedBy.handle }, ' prende il posto di ', { handle: w.handle }]
        : [{ handle: w.handle }, ' si ritira'];
    const detail =
      w.mode === 'annulled'
        ? 'Le sue partite sono annullate'
        : w.mode === 'forfeit'
        ? 'Le partite che restavano vanno agli avversari'
        : w.late && w.fromRound
        ? `Gioca dal Turno ${w.fromRound}`
        : 'Gioca le partite che restavano';
    events.push({ key: `${CURRENT}:w:${i}`, kind: 'withdrawal', at, emoji: w.mode === 'replaced' ? '🔄' : '🚪', parts, detail });
  });

  // The whole calendar, games still to create on Lichess included: for summits, rounds and the title race
  const calendar = withScheduledGames(history, schedule);
  const summits = summitGames(input.players, calendar, gameStates);
  const games: ScoredGame[] = [];
  const finishedAt = new Map<HistoryGame, number>();
  history.forEach((g, i) => {
    const s = stateOf(g, gameStates);
    const result = scoredResult(s);
    if (!s || !result || isVoid(s)) return;
    const forfeit = s.status === 'forfeit';
    // A result decided by the organizer ends when it was decided (lib/decisions.ts: lastMoveAt)
    const atTable = decidedAtTable(s.status);
    const at = forfeit ? forfeitAt.get(`${g.round}|${lower(g.white)}|${lower(g.black)}`) : s.lastMoveAt;
    if (typeof at !== 'number' || !(at > 0)) return;
    finishedAt.set(g, at);
    const id = extractGameId(g.url) || undefined;
    const board = atTable && s.status !== 'cheat' ? { white: g.white, black: g.black } : playersOnBoard(g, s, handles);
    games.push({
      key: id ?? `${g.round}|${g.white}|${g.black}|${i}`,
      round: g.round,
      white: g.white,
      black: g.black,
      boardWhite: board.white,
      boardBlack: board.black,
      result,
      status: s.status,
      plies: s.moves?.trim() ? s.moves.trim().split(/\s+/).length : undefined,
      opening: s.opening?.name,
      at,
      id,
      upset: !atTable && !!upsetOf(s, elo, { ...board, round: g.round, id }),
      master: !!family && playsFamily(s.opening?.name, family),
      summit: summits.has(summitKey(g)),
      silent: decidedAtTable(s.status),
    });
  });
  events.push(...gameEvents(games, CURRENT, masterLabelOf(input.masterName), input.archives?.length ? pastWinnersOf(input.archives) : undefined));

  // The end of the season, with the last game: who won it (the title is written at the closing)
  const progress = computeSeasonProgress(history, gameStates, schedule);
  let seasonEnd: number | undefined;
  if (progress.total > 0 && progress.finished === progress.total && games.length > 0) {
    seasonEnd = Math.max(...games.map((g) => g.at));
    // The Scudetto to the first of who can win it (fair play)
    const end = endParts(scudettoContenders(finalTable(games), outForFairPlay(input.fairPlayBan, history, gameStates)), season, scudettoTitle(input.masterName));
    if (end) events.push({ key: `${CURRENT}:e`, kind: 'end', at: seasonEnd, emoji: '🏆', ...end });
  }
  if (elo) events.push(...objectiveEvents(input, elo, calendar, seasonEnd));
  if (input.pledges) events.push(...pledgeEvents(input.pledges));

  // Rounds over: with their last game, and who leads then. The last one is the end of the season.
  const byRoundGames = new Map<string, HistoryGame[]>();
  calendar.forEach((g) => byRoundGames.set(g.round, [...(byRoundGames.get(g.round) ?? []), g]));
  [...byRoundGames.keys()].sort(byRound).forEach((round) => {
    const times = byRoundGames.get(round)!.map((g) => finishedAt.get(g));
    if (times.some((t) => t === undefined)) return;
    const at = Math.max(...(times as number[]));
    if (at === seasonEnd) return;
    const leaders = leadersOf(finalTable(games.filter((g) => g.at <= at)));
    const parts: ActivityPart[] = [`Si chiude il turno ${round}`];
    if (leaders.length > 0 && leaders.length <= 3) {
      parts.push(': in testa ');
      leaders.forEach((l, i) => {
        if (i > 0) parts.push(i === leaders.length - 1 ? ' e ' : ', ');
        parts.push({ handle: l.handle });
      });
    }
    events.push({
      key: `${CURRENT}:c:${round}`,
      kind: 'roundEnd',
      at,
      emoji: '✅',
      parts,
      ...(leaders.length > 0 ? { detail: `${leaders.length > 3 ? `${leaders.length} giocatori in testa ` : ''}con ${pointsText(leaders[0].points)}` } : {}),
    });
  });

  // Campione matematico: the first moment nobody can reach the leader any more, the season not over
  const moments = [...new Set(games.map((g) => g.at))].sort((a, b) => a - b);
  for (const t of moments) {
    const view = calendar.map((g) => {
      const at = finishedAt.get(g);
      return { ...g, url: '', lichess: at !== undefined && at <= t ? stateOf(g, gameStates) : undefined };
    });
    const race = titleRace(input.players, view, {}, outForFairPlay(input.fairPlayBan, history, gameStates));
    if (!race?.champion) continue;
    const ahead = race.roundsLeft === 1 ? "con un turno d'anticipo" : `con ${race.roundsLeft} turni d'anticipo`;
    events.push({
      key: `${CURRENT}:m`,
      kind: 'champion',
      at: t,
      emoji: '👑',
      parts: [{ handle: race.champion.handle }, ` vince matematicamente lo ${scudettoTitle(input.masterName)}: nessuno può più arrivare in testa`],
      detail: ahead,
    });
    break;
  }
  return sortEvents(events);
}

// Who accepted the rules, each when they did, and once everyone has, a moment of its own: accepting
// for somebody else would be seen by everyone
function pledgeEvents(status: PledgeStatus): ActivityEvent[] {
  const events: ActivityEvent[] = status.accepted.map((p) => ({
    key: `${CURRENT}:pl:${p.handle}`,
    kind: 'pledge',
    at: p.at,
    emoji: '📜',
    parts: [{ handle: p.handle }, ' accetta il regolamento'],
    link: { href: publicViewHref('rules'), label: 'Leggi' },
  }));
  const last = status.accepted[status.accepted.length - 1];
  if (status.all && last) {
    events.push({
      key: `${CURRENT}:pla`,
      kind: 'pledges',
      at: last.at,
      emoji: '🤝',
      parts: ['Tutti hanno accettato il regolamento: si gioca con le proprie forze'],
    });
  }
  return events;
}

// "Anna vince il Trofeo Pillsbury", "Anna e Bruno vincono il Trofeo Pillsbury"
function pillsburyParts(handles: string[]): ActivityPart[] {
  const parts: ActivityPart[] = [];
  handles.forEach((h, i) => {
    if (i > 0) parts.push(i === handles.length - 1 ? ' e ' : ', ');
    parts.push({ handle: h });
  });
  parts.push(handles.length === 1 ? ' vince il Trofeo Pillsbury' : ' vincono il Trofeo Pillsbury');
  return parts;
}

// "+1½ punti", "+1 punto"
const morePoints = (n: number) => `+${pointsText(roundHalf(n))}`;

// The objectives of the season (the pronostico, as the Pillsbury table shows it) and the Trofeo
// Pillsbury. An objective is reached when the points on the games that count for it (not those at
// the table, nor those against an esordiente) come to it: a moment for everyone, strong or not,
// since it is measured on what was expected of each. An esordiente's is the strongest player's
// (see seasonForecast); who left has none.
// The trophy is told with the end of the season, as the awards give it (lib/awards.ts).
function objectiveEvents(input: CurrentSeasonInput, elo: EloReport, calendar: HistoryGame[], seasonEnd: number | undefined): ActivityEvent[] {
  const events: ActivityEvent[] = [];
  const { players, history, gameStates } = input;
  const handles = players.map((p) => p.handle);
  const season = currentSeason(elo);
  const board = boardCalendar(raceCalendar(calendar, gameStates), gameStates, handles);
  const finished = [...eloSeasonFromCurrent(handles, history, gameStates).games]
    .filter((g) => typeof g.end === 'number')
    .sort((a, b) => a.end! - b.end!);
  const left = new Set((input.withdrawals ?? []).filter((w) => w.mode !== 'replaced').map((w) => lower(w.handle)));
  // Who can win no trophy has no objective (the Trofeo Pillsbury's)
  outForFairPlay(input.fairPlayBan, history, gameStates).forEach((h) => left.add(h));
  players.forEach((p) => {
    const me = lower(p.handle);
    if (left.has(me)) return;
    const f = seasonForecast(p.handle, season, board, finished);
    if (!f) return;
    // The moment objectiveReached (lib/pillsbury.ts) became true: the same target, the same points
    const target = pronosticoPoints(f);
    if (target <= 0) return;
    let points = 0;
    for (const g of finished) {
      const side = lower(g.white) === me ? 'white' : lower(g.black) === me ? 'black' : null;
      if (!side) continue;
      const opp = lower(side === 'white' ? g.black : g.white);
      if (season.newcomers.has(opp)) continue;
      points += scoreFor(g.result, side === 'white');
      if (points >= target) {
        events.push({
          key: `${CURRENT}:o:${me}`,
          kind: 'objective',
          at: g.end!,
          emoji: '🎯',
          parts: [{ handle: p.handle }, ' raggiunge il suo obiettivo della stagione'],
          detail: `Obiettivo: ${pointsText(target)}`,
          link: { href: publicViewHref('pillsbury'), label: 'Pillsbury' },
        });
        break;
      }
    }
  });

  if (seasonEnd !== undefined) {
    const race = pillsburyRace(players, elo, calendar, history, gameStates, input.withdrawals, input.fairPlayBan);
    const top = pillsburyWinners(race);
    const best = top[0];
    if (best) {
      events.push({
        key: `${CURRENT}:p`,
        kind: 'pillsbury',
        at: seasonEnd,
        emoji: PILLSBURY_EMOJI,
        parts: pillsburyParts(top.map((r) => r.handle)),
        detail: top.length === 1 ? `${morePoints(best.gap)} sul suo obiettivo` : `${morePoints(best.gap)} sull'obiettivo`,
      });
    }
  }
  return events;
}

// Points, Sonneborn-Berger and wins of the scored games, as the standings
function finalTable(games: ScoredGame[]) {
  const pts = new Map<string, number>();
  const won = new Map<string, number>();
  const name = new Map<string, string>();
  games.forEach((g) => {
    const [s, t] = pointsOf(g.result);
    [
      [g.white, s],
      [g.black, t],
    ].forEach(([h, p]) => {
      const k = lower(h as string);
      name.set(k, h as string);
      pts.set(k, (pts.get(k) ?? 0) + (p as number));
      if (p === 1) won.set(k, (won.get(k) ?? 0) + 1);
    });
  });
  const sb = new Map<string, number>();
  games.forEach((g) => {
    const [s, t] = pointsOf(g.result);
    const w = lower(g.white);
    const b = lower(g.black);
    sb.set(w, (sb.get(w) ?? 0) + s * pts.get(b)!);
    sb.set(b, (sb.get(b) ?? 0) + t * pts.get(w)!);
  });
  return [...pts.keys()]
    .map((k) => ({ handle: name.get(k)!, points: pts.get(k)!, sb: sb.get(k) ?? 0, won: won.get(k) ?? 0 }))
    .sort((x, y) => y.points - x.points || y.sb - x.sb || y.won - x.won);
}

// The season's name for a sentence: older archives carry the tournament's title before it
// ("Scacchi & Chill - Stagione 1"), which reads oddly in "vince la …"
export function seasonLabel(archive: Pick<SeasonArchive, 'season' | 'title'>): string {
  const title = archive.title?.trim();
  if (!title || !archive.season.startsWith(title)) return archive.season;
  const rest = archive.season.slice(title.length).replace(/^\s*[-–—:·]\s*/, '').trim();
  return rest || archive.season;
}

// An archived season: the results kept with it (those with the time of their last move), the
// leaders, and who won it, from its final table. Rounds and withdrawals have no date in the archive.
export function archivedSeasonActivity(archive: SeasonArchive, elo?: EloReport): ActivityEvent[] {
  const family = openingFamily(archive.masterOpening);
  const games: ScoredGame[] = [];
  (archive.games ?? []).forEach((g, i) => {
    if (typeof g.end !== 'number' || !(g.end > 0)) return;
    const ratings = elo?.before.get(gameKey(g, archive.id));
    games.push({
      key: g.id ?? `${g.round}|${g.white}|${g.black}|${i}`,
      round: g.round,
      white: g.white,
      black: g.black,
      boardWhite: g.white,
      boardBlack: g.black,
      result: g.result,
      status: g.status,
      plies: g.plies,
      opening: g.opening,
      at: g.end,
      id: g.id,
      upset: !decidedAtTable(g.status) && !!upsetFrom(g.result, ratings),
      master: !!family && playsFamily(g.opening, family),
      silent: decidedAtTable(g.status),
    });
  });
  const events = gameEvents(games, archive.id, masterLabelOf(archive.masterName));
  const at = games.length > 0 ? Math.max(...games.map((g) => g.at)) : Date.parse(archive.archivedAt);
  const end = endParts(scudettoContenders(archive.standings, new Set(archive.noTrophies ?? [])), seasonLabel(archive), scudettoTitle(archive.masterName));
  if (end && Number.isFinite(at)) events.push({ key: `${archive.id}:e`, kind: 'end', at, emoji: '🏆', ...end });
  const award = archive.awards?.find((a) => a.id === PILLSBURY_ID);
  if (award && award.winners.length > 0 && Number.isFinite(at)) {
    events.push({
      key: `${archive.id}:p`,
      kind: 'pillsbury',
      at,
      emoji: PILLSBURY_EMOJI,
      parts: pillsburyParts(award.winners.map((w) => w.handle)),
      detail: award.detail || undefined,
    });
  }
  return sortEvents(events);
}

// Newest first; at the same moment, the later event first (a leader after the result that made them)
const ORDER: Record<ActivityKind, number> = {
  season: 0,
  round: 1,
  anecdote: 2,
  withdrawal: 3,
  result: 4,
  firstWin: 5,
  streak: 5,
  leader: 6,
  champion: 7,
  objective: 6,
  roundEnd: 8,
  end: 9,
  pillsbury: 10,
  pledge: 0,
  pledges: 1,
};
export function sortEvents(events: ActivityEvent[]): ActivityEvent[] {
  return events
    .map((e, n) => ({ e, n }))
    .sort((a, b) => b.e.at - a.e.at || ORDER[b.e.kind] - ORDER[a.e.kind] || b.n - a.n)
    .map(({ e }) => e);
}

// Whether an event happened after the last visit (none on a first visit)
export const isNewSince = (e: ActivityEvent, lastVisit: number | undefined) => lastVisit !== undefined && e.at > lastVisit;

// The frame of the season (rounds and anecdotes) and the moments worth telling: the three weights
// of the cronaca. Only what is not frame counts as news.
export const FRAME_KINDS = new Set<ActivityKind>(['season', 'round', 'roundEnd', 'anecdote', 'pledge']);
export const HIGHLIGHT_KINDS = new Set<ActivityKind>(['leader', 'firstWin', 'streak', 'objective', 'champion', 'end', 'pillsbury', 'pledges']);

// The events since the last visit worth calling news, newest first
export const newsSince = (events: ActivityEvent[], lastVisit: number | undefined) =>
  events.filter((e) => !FRAME_KINDS.has(e.kind) && isNewSince(e, lastVisit));


