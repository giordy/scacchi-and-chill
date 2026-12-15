import { AppConfig, HistoryGame, LichessExportGame, ScheduledMatch, SeasonArchive } from '../types';
import { computeStandings, leadersOf, leaderText, PlayerStanding, pointsText, seasonStarted, sharedRanks } from './standings';
import { scudettoTitle } from './masterOpening';
import { extractGameId, fill, formatDeadline, getApproxMoves, HIDDEN_PLIES } from './utils';
import { gamePhase, GamePhase } from './phase';
import { upsetOf } from './upset';
import { roundHalf, tournamentElo } from './tournamentElo';
import { byOrganizer, byRound, DOUBLE_LOSS, fullMovesOf, isVoid, nameFrom, pliesOf, storedStates } from './games';
import { summitGames, summitKey } from './summit';
import { computeSeasonProgress, gameProgress } from './progress';
import { PILLSBURY_EMOJI, PILLSBURY_TITLE, PillsburyRace, pillsburyRace, pillsburyWinners } from './pillsbury';
import { outForFairPlay, scudettoContenders } from './fairPlay';
import { withScheduledGames } from './publicGames';
import { formatRoundEnd, MAX_OPEN_GAMES, roundEndOf, roundExpired, WaitReason } from './roundDeadline';

const DAY_MS = 86400000;

// When the round's Lichess links expire: the challenges were created with an expiry counted from
// their creation, so the deadline comes from the oldest created game, not from when the message is
// written. Without a creation time it falls back to now (the links are about to be created).
export function roundDeadline(games: { createdAt?: number }[], expiryDays: number, now = Date.now()): number {
  const created = games.map((g) => g.createdAt).filter((t): t is number => typeof t === 'number' && t > 0);
  const start = created.length > 0 ? Math.min(...created) : now;
  return start + expiryDays * DAY_MS;
}

// "3 finite · 1 in corso": only the non-zero parts, with the right singular
export function roundSummary(count: { finished: number; ongoing: number; pending: number }): string {
  const parts: string[] = [];
  if (count.finished > 0) parts.push(`${count.finished} ${count.finished === 1 ? 'finita' : 'finite'}`);
  if (count.ongoing > 0) parts.push(`${count.ongoing} in corso`);
  if (count.pending > 0) parts.push(`${count.pending} da avviare`);
  return parts.join(' · ');
}

// Who leads, with the same rule and words as the site's header (tied leaders named together)
export function leaderLine(standings: PlayerStanding[]): string {
  const text = leaderText(standings).trim();
  return text ? `🥇 ${text}` : '';
}

// Who follows right behind the leader(s), on the next point band (positive points only)
export function chasersLine(standings: PlayerStanding[]): string {
  const leaders = leadersOf(standings);
  if (leaders.length === 0) return '';
  const leaderHandles = new Set(leaders.map((l) => l.handle));
  const rest = standings.filter((s) => !leaderHandles.has(s.handle) && s.points > 0);
  if (rest.length === 0) return '';
  const top = rest[0].points;
  const chasers = rest.filter((s) => s.points === top);
  const pts = String(top).replace('.5', '½').replace(/^0½/, '½');
  if (chasers.length === 1) return `Segue ${chasers[0].name} a ${pts}.`;
  if (chasers.length > 3) return `Seguono in ${chasers.length} a ${pts}.`;
  return `Seguono ${namesList(chasers.map((c) => c.name))} a ${pts}.`;
}

// At the end of the season, in place of who leads: who wins the Scudetto, tied winners together
//   🏆 *Scudetto Capablanca* a Anna, con 13½ punti
export function scudettoLine(standings: PlayerStanding[], trophy: string): string {
  const leaders = leadersOf(standings);
  if (leaders.length === 0) return '';
  const names = leaders.map((l) => l.name);
  const who = names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}` : names[0];
  return `🏆 *${trophy}* a ${who}, ${names.length > 1 ? 'a pari merito ' : ''}con ${pointsText(leaders[0].points)}`;
}

// At the end of a round: the whole table, compact, with the places shared as on the site
//   📈 *Classifica dopo il Turno 2*
//   1. Carla – 2 punti
//   2. Anna 👑 – 1½ punti
// The crown marks the reigning champion(s), the medal who holds the Trofeo Pillsbury (lower-case
// handles), as in the site's table: only here, once per round, not on every game line.
// laterNote: the games of later rounds already in the table (laterGamesNote), said beside the title
export function standingsBlock(standings: PlayerStanding[], round: string, champions: string[] = [], pillsbury: string[] = [], laterNote = ''): string {
  if (!seasonStarted(standings)) return '';
  const ranks = sharedRanks(standings);
  const marks = (s: PlayerStanding) =>
    (champions.includes(s.handle.toLowerCase()) ? ' 👑' : '') + (pillsbury.includes(s.handle.toLowerCase()) ? ` ${PILLSBURY_EMOJI}` : '');
  const rows = standings.map((s, i) => `${ranks[i]}. ${s.name}${marks(s)} – ${pointsText(s.points)}`);
  return [`📈 *Classifica dopo il Turno ${round}*${laterNote ? ` (${laterNote})` : ''}`, ...rows].join('\n');
}

// With overlapping rounds the table at the end of a round already counts the games of a later round
// that are over: one round per such game. "con 2 partite già finite del Turno 4"; "" for none
export function laterGamesNote(rounds: string[]): string {
  const n = rounds.length;
  if (n === 0) return '';
  const what = n === 1 ? '1 partita già finita' : `${n} partite già finite`;
  return new Set(rounds).size === 1 ? `con ${what} del Turno ${rounds[0]}` : `con ${what} dei turni successivi`;
}

const PHASE_TEXT: Record<GamePhase, string> = {
  opening: "in apertura",
  middlegame: "nel mediogioco",
  endgame: "nel finale",
};

// The state the bulletin reads of a game: fresh from Lichess for the open games; a finished game keeps
// its stored (final) result, and a game won by forfeit after a withdrawal has no Lichess link: its
// result is stored with it. A result decided by the organizer wins over Lichess (lib/decisions.ts)
export function bulletinState(g: HistoryGame, states: Record<string, LichessExportGame>): LichessExportGame | undefined {
  if (byOrganizer(g.lichess?.status)) return g.lichess;
  const id = extractGameId(g.url);
  if (!id) return g.lichess;
  return states[id] ?? (gameProgress(g.lichess) === 'finished' ? g.lichess : undefined);
}

// Over, for the bulletin: a result on the board or decided by the organizer. A void game (aborted,
// never started) is still to be replayed, so its round is not over yet
export const gameDone = (s?: LichessExportGame): boolean =>
  !!s && (byOrganizer(s.status) || (gameProgress(s) === 'finished' && !isVoid(s)));

// The rounds with a game not over yet, in round order (history with the withdrawals applied). The
// weekly bulletin is the last one's; the others are told at its bottom, in short, until they end and
// get their own message of the round's end
export function openRounds(history: HistoryGame[], states: Record<string, LichessExportGame>): string[] {
  const open = new Set(history.filter((g) => !gameDone(bulletinState(g, states))).map((g) => g.round));
  return [...open].sort(byRound);
}

// The games in the order of the calendar; those not in it after the others, as they come
export function inCalendarOrder(games: HistoryGame[], schedule: ScheduledMatch[] = []): HistoryGame[] {
  if (schedule.length === 0) return games;
  const index = (g: HistoryGame) => schedule.findIndex((m) => m.round === g.round && m.white === g.white && m.black === g.black);
  return [...games].sort((a, b) => {
    const [ia, ib] = [index(a), index(b)];
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return 0;
  });
}

// An earlier round still open, at the bottom of the weekly bulletin: only the games still open,
// in short mobile-friendly lines (finished games of that round wait for its end-of-round message)
//   🔚 *Ancora in corso dal Turno 3* (chiuso lunedì 7 dicembre)
//   ♟️ Anna – Carla
//      più di 20 mosse, nel mediogioco
export function tailSection({
  round,
  games,
  states,
  nameOf,
  idToHandle,
  end,
  expiryDays,
  now,
}: {
  round: string;
  games: HistoryGame[];
  states: Record<string, LichessExportGame>;
  nameOf: (handle: string) => string;
  idToHandle: (id?: string) => string | undefined;
  end?: number; // when the round ended (Turni con scadenza)
  expiryDays: number;
  now: number;
}): string {
  const open = games.filter((g) => !gameDone(bulletinState(g, states)));
  if (open.length === 0) return '';
  const lines = open.map((g) => {
    const s = bulletinState(g, states);
    const white = nameOf(idToHandle(s?.players?.white?.user?.id) ?? g.white);
    const black = nameOf(idToHandle(s?.players?.black?.user?.id) ?? g.black);
    const pair = `${white} – ${black}`;
    if (!s) {
      const deadline = roundDeadline([g], expiryDays, now);
      return now > deadline
        ? `🔁 ${pair}: link scaduto`
        : `🔗 ${pair}: da accettare entro ${formatDeadline(deadline)}`;
    }
    if (s.status === 'created' || s.status === 'started') {
      const approx = getApproxMoves(pliesOf(s));
      const phase = gamePhase(s);
      const progress = [approx.approxMoves, phase && PHASE_TEXT[phase]].filter(Boolean).join(', ');
      return progress ? `♟️ ${pair}\n   ${progress}` : `♟️ ${pair}: in corso`;
    }
    return `🚫 ${pair}: partita annullata`;
  });
  const closed = end !== undefined && roundExpired(end, now) ? ` (chiuso ${formatRoundEnd(end)})` : '';
  return [`🔚 *Ancora in corso dal Turno ${round}*${closed}`, ...lines].join('\n');
}

// "Anna", "Anna e Bruno", "Anna, Bruno e Carla"
const namesList = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}` : names[0] ?? '');
// Half points beyond the objective, as in the site's table: 1.5 -> "+1½", 0.5 -> "+½"
const overText = (n: number) => `+${String(roundHalf(n)).replace('.5', '½').replace(/^0½/, '½')}`;

// At the end of a round, under the standings: the race for the Trofeo Pillsbury in one line. Good news
// only, as on the site: who is above the objective (▲), at most three, each with the half points beyond
// it; never who is in line or below (in a small group, naming those in line would point at the others).
// Nobody above yet: the race is open.
//   🏅 *Trofeo Pillsbury* (punti oltre le attese): Carla +1, Anna +½, Bruno +½
// At the end of the season the winner instead, by the same rule as the season's awards (who share the
// best are named together), or that nobody went beyond the objective and the trophy is not given.
//   🏅 *Trofeo Pillsbury* a Carla, +2 punti oltre le attese
export function pillsburyLine(race: PillsburyRace, nameOf: (handle: string) => string, seasonOver = false): string {
  if (race.suspended || race.rows.length === 0) return '';
  const up = race.rows.filter((r) => r.trend === 'up');
  if (seasonOver) {
    const top = pillsburyWinners(race);
    if (top.length === 0) return `${PILLSBURY_EMOJI} *${PILLSBURY_TITLE}:* nessuno è andato oltre le attese, quest'anno non viene assegnato`;
    const best = top[0].gap;
    const winners = top.map((r) => nameOf(r.handle));
    return `${PILLSBURY_EMOJI} *${PILLSBURY_TITLE}* a ${namesList(winners)}, ${overText(best)} ${roundHalf(best) <= 1 ? 'punto' : 'punti'} oltre le attese`;
  }
  if (up.length === 0) return `${PILLSBURY_EMOJI} *${PILLSBURY_TITLE}:* corsa ancora aperta, nessuno finora sopra le attese`;
  const names = up.slice(0, 3).map((r) => `${nameOf(r.handle)} ${overText(r.gap)}`);
  return `${PILLSBURY_EMOJI} *${PILLSBURY_TITLE}* (punti oltre le attese): ${names.join(', ')}`;
}

// Lichess study search for an opening, readable in a chat ("+" instead of "%20")
export const studySearchUrl = (opening: string) =>
  `https://lichess.org/study/search?q=${encodeURIComponent(opening).replace(/%20/g, '+')}&order=popular`;

export interface BulletinInput {
  round: string;
  games: HistoryGame[]; // the round's games, in calendar order
  states: Record<string, LichessExportGame>; // fresh from Lichess, for the games not finished yet
  history: HistoryGame[]; // the whole season, withdrawals applied (for standings and summits)
  config: AppConfig;
  expiryDays: number;
  now?: number;
  random?: () => number; // which phrase of each list; Math.random unless a test fixes it
  seasons?: SeasonArchive[]; // archived seasons, for the Elo del torneo of the colpacci
  siteUrl?: string; // the site's home: full standings, replay and key moments at the round's end
  matchesUrl?: string; // the site's Partite tab: where to follow the games during the round
  roundEnd?: number; // Turni con scadenza (lib/roundDeadline.ts): when the round ends
  nextWait?: WaitReason; // the next round waits (lib/roundDeadline.ts roundWait), and why
}

export interface Bulletin {
  text: string;
  details: string[]; // what was read from Lichess, game by game (shown to the organizer)
  isComplete: boolean;
  tails: string[]; // the earlier rounds still open, told at the bottom (newest first)
}

// Picks phrases at random without repeating one of a list until all were used
export function phrasePicker(phrases: Record<string, unknown>, random: () => number = Math.random) {
  const used: Record<string, Set<number>> = {};
  return (key: string): string => {
    const list = Array.isArray(phrases[key]) ? (phrases[key] as string[]) : [];
    if (list.length === 0) return "";
    const seen = (used[key] ??= new Set());
    if (seen.size >= list.length) seen.clear();
    const free = list.map((_, i) => i).filter((i) => !seen.has(i));
    const i = free[Math.min(free.length - 1, Math.floor(random() * free.length))];
    seen.add(i);
    return list[i];
  };
}

// The WhatsApp message on the state of a round, from the games and what Lichess says of them.
// Kept short for mobile screens: openings, studies, replay and full standings live on the site.
export function buildBulletin({ round, games, states, history, config, expiryDays, now = Date.now(), random, seasons = [], siteUrl, matchesUrl, roundEnd, nextWait }: BulletinInput): Bulletin {
  const nameOf = nameFrom(config.players);
  const idToHandle = (id?: string) =>
    config.players.find((p) => p.handle.toLowerCase() === String(id ?? "").toLowerCase())?.handle;
  const count = { finished: 0, ongoing: 0, pending: 0 };
  const detailsList: string[] = [];
  const toAccept: string[] = []; // games whose challenge is still to accept, "Anna–Bruno"

  const pickFor = phrasePicker(config.statusPhrases, random);

  // Each challenge expires on its own (a link recreated later has a later deadline); the one written
  // under the games is the earliest of those still open, or the round's when none was created yet
  const deadlineOf = (g: HistoryGame) => roundDeadline([g], expiryDays, now);
  const openDeadlines = games.map(deadlineOf).filter((d) => d >= now);
  const deadlineMs = openDeadlines.length > 0 ? Math.min(...openDeadlines) : roundDeadline(games, expiryDays, now);

  // Saved results plus the fresh ones, for the standings
  const allStates: Record<string, LichessExportGame> = { ...storedStates(history), ...states };
  // Scontro al vertice: same rule as the badge on the site
  const summits = summitGames(config.players, history, allStates);
  // Colpaccio: same rule as the badge on the site, on the Elo del torneo
  const elo = tournamentElo(seasons, config.players.map((p) => p.handle), history, allStates, config.tournament?.seeds);

  // Build both the compact weekly line and the round-end line per game, then pick by isRoundComplete
  const weeklyLines: string[] = [];
  const finalLines: string[] = [];

  games.forEach((g, i) => {
    const id = extractGameId(g.url);
    const s = bulletinState(g, states);
    const white = idToHandle(s?.players?.white?.user?.id) ?? g.white;
    const black = idToHandle(s?.players?.black?.user?.id) ?? g.black;
    const pair = `*${nameOf(white)}* – *${nameOf(black)}*`;
    const prefix = config.numberEmojis[i] ? `${config.numberEmojis[i]} ` : `${i + 1}. `;
    const summit = summits.get(summitKey(g));
    const summitSub = summit ? `   🔝 ${summit}` : "";

    if (!s) {
      count.pending++;
      const linkExpired = now > deadlineOf(g);
      if (!linkExpired) toAccept.push(`${nameOf(white)}–${nameOf(black)}`);
      weeklyLines.push(linkExpired ? `🔁 ${pair}: link scaduto` : `⏳ ${pair}: da avviare`);
      finalLines.push(`${prefix}${pair}`);
      detailsList.push(`${i + 1}. ${id}: non ancora trovata su Lichess (sfida non ancora accettata)`);
    } else if (s.status === "created" || s.status === "started") {
      count.ongoing++;
      // Lichess shows ongoing games 3 plies late (anti-cheat): approximate moves and phase only
      const plies = pliesOf(s);
      const approx = getApproxMoves(plies);
      const lichessPhase = gamePhase(s);
      const progress = [approx.approxMoves, lichessPhase && PHASE_TEXT[lichessPhase]].filter(Boolean).join(", ");

      weeklyLines.push(
        [
          progress ? `♟️ ${pair}` : `♟️ ${pair}: in corso`,
          summitSub,
          progress ? `   ${progress}` : "",
        ].filter(Boolean).join("\n")
      );
      finalLines.push(`${prefix}${pair}`);

      detailsList.push(
        `${i + 1}. ${id}: bianco=${s.players?.white?.user?.name ?? "?"}, nero=${s.players?.black?.user?.name ?? "?"}, ` +
          `semimosse visibili via API=${plies} (Lichess ne nasconde fino a ${HIDDEN_PLIES}), ~${approx.approxMoves}, fase Lichess=${lichessPhase ?? "n/d"}`
      );
    } else if (byOrganizer(s.status)) {
      count.finished++;
      const result = s.status === DOUBLE_LOSS ? "0-0" : s.winner === "white" ? "1-0" : s.winner === "black" ? "0-1" : "½-½";
      weeklyLines.push(`⚖️ ${pair} *(${result})*\n   deciso dall'organizzatore`);
      finalLines.push(`${prefix}${pair} *(${result})*\n   ⚖️ deciso dall'organizzatore`);
      detailsList.push(`${i + 1}. ${id || "senza link"}: risultato deciso dall'organizzatore`);
    } else if (isVoid(s)) {
      weeklyLines.push(`🚫 ${pair}: partita annullata`);
      finalLines.push(`${prefix}${pair}: partita annullata`);
      detailsList.push(`${i + 1}. ${id}: stato ${s.status}`);
    } else {
      count.finished++;
      const moves = fullMovesOf(s);
      const opening = s.opening?.name ?? "";
      const result = s.winner === "white" ? "1-0" : s.winner === "black" ? "0-1" : "½-½";

      let upsetSub = "";
      const upset = upsetOf(s, elo, { round: g.round, white: g.white, black: g.black, id: id || undefined });
      if (upset) {
        const player = upset.player === "white" ? white : black;
        upsetSub =
          upset.kind === "win"
            ? `   💥 Colpaccio di ${nameOf(player)}`
            : `   🛡️ Colpaccio di patta: ${nameOf(player)}`;
      }

      weeklyLines.push([`✅ ${pair} *(${result})*`, summitSub].filter(Boolean).join("\n"));
      finalLines.push([`${prefix}${pair} *(${result})*`, summitSub, upsetSub].filter(Boolean).join("\n"));

      detailsList.push(
        `${i + 1}. ${id}: stato ${s.status}, vincitore ${s.winner ?? "nessuno"}, mosse ${moves}, Elo bianco ${s.players?.white?.rating ?? "?"}${s.players?.white?.provisional ? "?" : ""}, Elo nero ${s.players?.black?.rating ?? "?"}${s.players?.black?.provisional ? "?" : ""}, apertura ${
          opening || "n/d"
        }`
      );
    }
  });

  const isRoundComplete = games.length > 0 && count.finished === games.length;

  const headerTemplate =
    isRoundComplete && config.statusPhrases.roundEndHeader && config.statusPhrases.roundEndHeader.length > 0
      ? pickFor("roundEndHeader")
      : pickFor("header");

  // At the end of the round: leader (or Scudetto at season end), chasers, and Trofeo Pillsbury;
  // the full standings live on the site.
  let leaderBlock = "";
  let pillsbury = "";
  if (isRoundComplete) {
    const { standings } = computeStandings(config.players, history, allStates);
    const progress = computeSeasonProgress(history, allStates, config.schedule ?? []);
    const seasonOver = progress.total > 0 && progress.finished === progress.total;
    const contenders = scudettoContenders(standings, outForFairPlay(config.tournament?.fairPlayAwardsBan, history, allStates));
    const isSeasonEnd = seasonOver && (config.schedule?.length ?? 0) > 0;
    const leader = isSeasonEnd ? scudettoLine(contenders, scudettoTitle(config.tournament?.masterName)) : leaderLine(standings);
    const later = history.filter((g) => byRound(g.round, round) > 0 && gameDone(bulletinState(g, allStates))).map((g) => g.round);
    const laterNote = laterGamesNote(later);
    leaderBlock = [
      leader,
      !isSeasonEnd ? chasersLine(standings) : "",
      laterNote ? `_(${laterNote})_` : "",
    ]
      .filter(Boolean)
      .join("\n");
    // The second trophy, after the Scudetto; from the second season (in the first all are esordienti)
    if (seasons.length > 0) {
      const calendar = withScheduledGames(history, config.schedule ?? []);
      pillsbury = pillsburyLine(pillsburyRace(config.players, elo, calendar, history, allStates, config.tournament?.withdrawals, config.tournament?.fairPlayAwardsBan), nameOf, seasonOver);
    }
  }

  // The challenges still to accept, with their one deadline
  const reminder =
    toAccept.length > 0 ? `⏳ *Da accettare entro ${formatDeadline(deadlineMs)}:* ${toAccept.join(", ")}` : "";

  // Turni con scadenza: until when the round goes on, while it does; once over, that the games still
  // open go on (the next round can start)
  const deadline =
    roundEnd === undefined || isRoundComplete
      ? ""
      : roundExpired(roundEnd, now)
      ? nextWait === 'final'
        ? `🗓️ *Il turno si è chiuso* ${formatRoundEnd(roundEnd)}: ultime giornate, il prossimo parte quando sono finite tutte le partite.`
        : nextWait === 'busy'
        ? `🗓️ *Il turno si è chiuso* ${formatRoundEnd(roundEnd)}: il prossimo parte quando chi ha già ${MAX_OPEN_GAMES} partite in corso ne chiude una.`
        : `🗓️ *Il turno si è chiuso* ${formatRoundEnd(roundEnd)}: le partite in corso continuano anche col turno successivo.`
      : `🗓️ *Il turno si chiude ${formatRoundEnd(roundEnd)}*`; // the date only, no countdown

  // Earlier rounds still open (only their open games), newest first, under this round's games
  const tailRounds = isRoundComplete
    ? []
    : openRounds(history, states)
        .filter((r) => byRound(r, round) < 0)
        .reverse();
  const tails = tailRounds
    .map((r) =>
      tailSection({
        round: r,
        games: inCalendarOrder(history.filter((g) => g.round === r), config.schedule),
        states,
        nameOf,
        idToHandle,
        end: roundEndOf(config.tournament, r),
        expiryDays,
        now,
      })
    )
    .filter(Boolean);

  const vars = { round, ...count, summary: roundSummary(count) };
  const headerBlock = isRoundComplete
    ? fill(headerTemplate, vars)
    : [fill(headerTemplate, vars), vars.summary].filter(Boolean).join("\n");
  const gamesBlock = (isRoundComplete ? finalLines : weeklyLines).join("\n");
  const siteLink = isRoundComplete
    ? siteUrl
      ? `🌐 Classifica completa, replay e momenti chiave: ${siteUrl}`
      : config.statusPhrases.infoLine ?? ""
    : matchesUrl
    ? `🌐 Partite live, mosse e classifica: ${matchesUrl}`
    : config.statusPhrases.infoLine ?? "";

  const textResult = [
    headerBlock,
    gamesBlock,
    [reminder, deadline].filter(Boolean).join("\n"),
    ...tails,
    [leaderBlock, pillsbury].filter(Boolean).join("\n"),
    config.statusPhrases.closing && config.statusPhrases.closing.length > 0 ? pickFor("closing") : "",
    siteLink,
  ]
    .filter(Boolean)
    .join("\n\n");

  return { text: textResult, details: detailsList, isComplete: isRoundComplete, tails: tailRounds };
}
