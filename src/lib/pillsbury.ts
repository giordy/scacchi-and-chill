// Trofeo Pillsbury: to who beat their pronostico by most in the season, that is made the most
// points beyond those expected from the Elo del torneo at its start (see seasonForecast), measured
// against how much they could be beyond it by chance (Forecast.spread): half a point beyond an
// objective that is sure is worth more than half a point beyond one that is not (a seed from Lichess,
// in a first season). Counted in points alone, the trophy went to the two newcomers of a season a
// third of the time instead of a quarter, on simulated seasons. Named
// after Harry Nelson Pillsbury, who in 1895, aged 22 and almost unknown, won Hastings ahead of
// Lasker, Steinitz, Tarrasch and Chigorin. Esordienti are in the race with the most ambitious
// objective, the strongest regular's (see seasonForecast), and the games against them count for no one
// else's; who left the season is out, and so are the games won or lost at the table.
import { EloSeed, HistoryGame, LichessExportGame, PillsburyEntry, Player, SeasonArchive, Withdrawal } from '../types';
import { boardCalendar, currentSeason, decidedAtTable, eloSeasonFromCurrent, EloReport, Forecast, isNewcomer, pronosticoPoints, roundHalf, seasonForecast, tournamentElo } from './tournamentElo';
import { isVoid, stateOf } from './games';
import { outForFairPlay } from './fairPlay';

export const PILLSBURY_ID = 'pillsbury';
// In text (WhatsApp, tooltips); on the site the trophy is drawn by components/PillsburyIcon
export const PILLSBURY_EMOJI = '🏅';
export const PILLSBURY_TITLE = 'Trofeo Pillsbury';
export const PILLSBURY_ORIGIN =
  "Nel 1895, a Hastings, Harry Nelson Pillsbury era un ventiduenne americano quasi sconosciuto, al suo primo grande torneo: lo vinse davanti a Lasker, Steinitz, Tarrasch e Čigorin, i più forti del mondo. È la sorpresa più famosa della storia degli scacchi.";

export type Trend = 'up' | 'same' | 'down';


// The games of the calendar an objective is made of: not those decided at the table (forfeits after a
// withdrawal, games closed for cheating: points in the standings, see decidedAtTable) nor those aborted
export function raceCalendar(calendar: HistoryGame[], gameStates: Record<string, LichessExportGame>): HistoryGame[] {
  return calendar.filter((g) => {
    const s = stateOf(g, gameStates);
    return !s || (!decidedAtTable(s.status) && !isVoid(s));
  });
}

// Whether a player has already made the points of their objective (the pronostico as shown, to the
// half point): a mark in the race table and a moment in the cronaca. Never with an objective of zero.
export const objectiveReached = (f: Forecast) => {
  const target = pronosticoPoints(f);
  return target > 0 && f.points >= target;
};

// The points at the end of the season if from here on each game goes as the Elo expects: those
// made, plus those expected from the games still to play. The "ritmo" of the race table.
export const projectedPoints = (f: Forecast) => roundHalf(f.points + Math.max(0, f.expected - f.expectedSoFar));

// Above, in line or below the objective, read from the numbers the table shows (the ritmo and the
// objective, both to the half point), so that the arrow never contradicts them: 7 and 6½ is ▼. At the
// end of the season the ritmo is the points made: the trophy goes to who is above (▲), that is at
// least half a point beyond the objective as shown.
export const shownGap = (f: Forecast) => projectedPoints(f) - pronosticoPoints(f);
export const trendOf = (f: Forecast): Trend => {
  const gap = shownGap(f);
  return gap > 0 ? 'up' : gap < 0 ? 'down' : 'same';
};


export interface PillsburyRow {
  handle: string;
  forecast: Forecast;
  over: number; // points beyond those expected so far, exact: with score, the order of the race
  gap: number; // the same as the table shows it, to the half point (shownGap): what the texts say
  score: number; // over measured against Forecast.spread: the order of the race
  trend: Trend;
}

// Who is out of the race (lower case), and has no objective: who left the season; a substitute who
// came late, with few games and an objective to match, as the rules say; and, once the rule applies,
// who had a game closed for cheating, out without a word as who left (the rules ask not to point at
// anyone on the site). The same for the race and the objectives of the cronaca (lib/activity.ts)
export function outOfRace(
  history: HistoryGame[],
  gameStates: Record<string, LichessExportGame>,
  withdrawals?: Withdrawal[],
  fairPlayBan?: boolean
): Set<string> {
  const left = new Set((withdrawals ?? []).filter((w) => w.mode !== 'replaced').map((w) => w.handle.toLowerCase()));
  (withdrawals ?? []).forEach((w) => w.late && w.replacedBy && left.add(w.replacedBy.handle.toLowerCase()));
  outForFairPlay(fairPlayBan, history, gameStates).forEach((h) => left.add(h));
  return left;
}

// With fewer players in the race the award says too little: suspended. The esordienti do not count
// for it: with the strongest player's objective they seldom make the race closer
export const PILLSBURY_MIN_PLAYERS = 4;

export interface PillsburyRace {
  suspended: boolean; // fewer than PILLSBURY_MIN_PLAYERS in the race
  rows: PillsburyRow[]; // who is in the race and has played a game that counts, best first
  waiting: string[]; // in the race, no game that counts yet
  counted: Record<string, { played: number; games: number }>; // games that count: played, in all
  forecasts: Record<string, Forecast>; // the objective of each player in the race
  newcomers: string[]; // esordienti: in the race with the strongest player's objective (in rows or waiting)
}

// The race of the current season, in the order of the players list for the ties and the waiting
export function pillsburyRace(
  players: Player[],
  report: EloReport,
  calendar: HistoryGame[], // the season's games, created and still to create
  history: HistoryGame[],
  gameStates: Record<string, LichessExportGame>,
  withdrawals?: Withdrawal[], // who left the season: out of the race (with forfeits they stay in the list)
  fairPlayBan?: boolean // TournamentMeta.fairPlayAwardsBan: a game closed for cheating puts its player out
): PillsburyRace {
  const season = currentSeason(report);
  const handles = players.map((p) => p.handle);
  const finished = eloSeasonFromCurrent(handles, history, gameStates).games;
  const board = boardCalendar(raceCalendar(calendar, gameStates), gameStates, handles);
  const left = outOfRace(history, gameStates, withdrawals, fairPlayBan);
  const rows: PillsburyRow[] = [];
  const waiting: string[] = [];
  const counted: PillsburyRace['counted'] = {};
  const forecasts: PillsburyRace['forecasts'] = {};
  const newcomers: string[] = [];
  players.forEach((p) => {
    if (left.has(p.handle.toLowerCase())) return;
    const f = seasonForecast(p.handle, season, board, finished);
    if (isNewcomer(season, p.handle)) newcomers.push(p.handle);
    if (!f) return;
    forecasts[p.handle] = f;
    counted[p.handle] = { played: f.played, games: f.games };
    if (f.played === 0) {
      waiting.push(p.handle);
      return;
    }
    const over = f.points - f.expectedSoFar;
    rows.push({ handle: p.handle, forecast: f, over, gap: shownGap(f), score: f.spread > 0 ? over / f.spread : 0, trend: trendOf(f) });
  });
  rows.sort((a, b) => b.score - a.score || b.over - a.over);
  const known = [...rows.map((r) => r.handle), ...waiting].filter((h) => !newcomers.includes(h));
  const suspended = known.length < PILLSBURY_MIN_PLAYERS;
  return { suspended, rows, waiting, newcomers, counted, forecasts };
}

// Who wins the trophy, once the season is over: the first in the race (a tie, to a millionth, wins
// together) of those above their objective as the table shows them (▲), and not when suspended.
// The same for the awards (lib/awards.ts), the bulletin, the cronaca and the race table.
export function pillsburyWinners(race: PillsburyRace): PillsburyRow[] {
  const above = race.rows.filter((r) => r.trend === 'up');
  const best = above[0];
  if (race.suspended || !best) return [];
  return above.filter((r) => Math.abs(r.score - best.score) < 1e-6);
}

// The race at the end of a season, as the awards see it: the season's games are its calendar, the
// Elo del torneo from the seasons archived before. The same for the awards, the archive and the
// player's «La stagione in breve», so that what they say never differs.
export function finalPillsburyRace(
  players: Player[],
  history: HistoryGame[],
  gameStates: Record<string, LichessExportGame>,
  seasons: SeasonArchive[], // archived before this season
  seeds?: EloSeed[],
  withdrawals?: Withdrawal[],
  fairPlayBan?: boolean
): PillsburyRace {
  const report = tournamentElo(seasons, players.map((p) => p.handle), history, gameStates, seeds);
  return pillsburyRace(players, report, history, history, gameStates, withdrawals, fairPlayBan);
}

const tidy = (n: number) => Math.round(n * 1000) / 1000;

// The final race as the archive keeps it (SeasonArchive.pillsbury), best first, for the player's
// «La stagione in breve»: kept at the close because the way the race is computed may change later,
// and the numbers shown must stay those the trophy was given by. Nothing when suspended.
export function pillsburyStandings(race: PillsburyRace): PillsburyEntry[] | undefined {
  if (race.suspended || race.rows.length === 0) return undefined;
  const winners = new Set(pillsburyWinners(race).map((r) => r.handle));
  let place = 0;
  return race.rows.map((r, i) => {
    // Shared places on a tie, to a millionth as the winners
    if (i === 0 || Math.abs(r.score - race.rows[i - 1].score) >= 1e-6) place = i + 1;
    const f = r.forecast;
    const entry: PillsburyEntry = { handle: r.handle, points: f.points, played: f.played, objective: tidy(f.expectedSoFar), spread: tidy(f.spread), score: tidy(r.score), place };
    if (winners.has(r.handle)) entry.winner = true;
    if (f.newcomer) entry.newcomer = true;
    return entry;
  });
}

// Who won the Trofeo Pillsbury of the latest archived season that gave it
export function reigningPillsbury(seasons: SeasonArchive[]): { season: string; handles: string[] } | undefined {
  const latest = [...seasons]
    .sort((a, b) => b.archivedAt.localeCompare(a.archivedAt))
    .find((s) => s.awards?.some((a) => a.id === PILLSBURY_ID));
  const award = latest?.awards?.find((a) => a.id === PILLSBURY_ID);
  if (!latest || !award) return undefined;
  return { season: latest.season, handles: award.winners.map((w) => w.handle.toLowerCase()) };
}

// Every season a player won it, oldest first
export function pillsburyWins(handle: string, seasons: SeasonArchive[]): string[] {
  return [...seasons]
    .sort((a, b) => a.archivedAt.localeCompare(b.archivedAt))
    .filter((s) => s.awards?.some((a) => a.id === PILLSBURY_ID && a.winners.some((w) => w.handle.toLowerCase() === handle.toLowerCase())))
    .map((s) => s.season);
}
