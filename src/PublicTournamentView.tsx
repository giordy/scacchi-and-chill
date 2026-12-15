import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppConfig, HistoryGame, LichessExportGame, Player, SeasonArchive, TournamentMeta } from "./types";
import { SeasonsHistory } from "./components/SeasonsHistory";
import { playerHref } from "./lib/routes";
import { championText, computeStandings, crossKind, isTied, leadersOf, leaderText, seasonStarted, sharedRanks } from "./lib/standings";
import { RankCell } from "./components/RankCell";
import { computeSeasonProgress } from "./lib/progress";
import { DEFAULT_TOURNAMENT } from "./lib/tournament";
import { onTabListKeyDown } from "./lib/tabKeys";
import { parsePublicView, publicViewHref, PublicTab, PublicView, tabOfView } from "./lib/routes";
import { useHash } from "./hooks/useHash";
import { useSwipeTabs } from "./hooks/useSwipeTabs";
import { useImageSrc } from "./hooks/useImageSrc";
import { periodLabel, periodOfGames } from "./lib/period";
import { adjacentTab, SwipeStep } from "./lib/swipe";
import { isReturnLeg, returnLegStart } from "./lib/legs";
import { MatchesByRound } from "./components/MatchesByRound";
import { summitRanks } from "./lib/summit";
import { reigningChampions } from "./lib/honours";
import { withdrawalNote } from "./lib/withdrawals";
import { needText, titleRace } from "./lib/titleRace";
import { SeasonStatsPanel } from "./components/SeasonStatsPanel";
import { seasonStats } from "./lib/seasonStats";
import { publishedAnecdotes } from "./lib/masterAnecdotes";
import { formatWhatsAppMarkup } from "./WhatsAppPreview";
import { withScheduledGames } from "./lib/publicGames";
import { computeSeasonAwards } from "./lib/awards";
import { tournamentElo } from "./lib/tournamentElo";
import { PillsburyRace } from "./components/PillsburyRace";
import { reigningPillsbury } from "./lib/pillsbury";
import { PillsburyIcon } from "./components/PillsburyIcon";
import { ScudettoIcon } from "./components/ScudettoIcon";
import { currentScudetto } from "./lib/scudetto";
import { extractGameId } from "./lib/utils";
import { finalRoundsOf, formatRoundEnd, MAX_OPEN_GAMES, roundDeadlinesOn, roundEndOf, roundExpired } from "./lib/roundDeadline";
import { useSeenMoves } from "./hooks/useSeenMoves";
import { lastMovesOf, newMoveIds, SeenMoves } from "./lib/seenMoves";
import { SeasonAwards } from "./components/SeasonAwards";
import { byRound, stateOf } from "./lib/games";
import { MASTER_OPENING_TITLE, masterSurname, openingFamily, playsFamily, scudettoTitle } from "./lib/masterOpening";
import { GameReplay } from "./components/GameReplay";
import { PresenceInfo } from "./lib/presence";
import { AllTimeSection } from "./components/AllTimeSection";
import { allTimeNameOf, allTimeRecords, allTimeTable, seasonsWithGames } from "./lib/allTime";
import { archivedGames, seasonDepartures } from "./lib/seasons";
import { holiday, seasonEndOn, showHoliday } from "./lib/holiday";
import { Timeline } from "./components/Timeline";
import { currentSeasonActivity, FRAME_KINDS, HIGHLIGHT_KINDS, newsSince } from "./lib/activity";
import { ActivityText } from "./components/Timeline";
import { useLastVisit } from "./hooks/useLastVisit";
import { outForFairPlay, scudettoContenders } from "./lib/fairPlay";
import { Pledge, pledgeStatus, rulesVersion } from "./lib/pledges";
import { PledgeBox } from "./components/PledgeBox";
import { PushToggle } from "./components/PushToggle";
import { PhotoViewer } from "./components/PhotoViewer";

interface PublicTournamentViewProps {
  config: AppConfig;
  tournamentMeta: TournamentMeta;
  history: HistoryGame[];
  gameStates: Record<string, LichessExportGame>;
  nameOf: (handle: string) => string;
  seasons?: SeasonArchive[];
  presence?: PresenceInfo; // when each player was last on Lichess
  movesRead?: boolean; // the games in progress have been read from Lichess at least once
  pledges?: Pledge[]; // who accepted the rules (lib/pledges.ts); undefined until read
  onPledged?: (p: Pledge) => void;
}

const TABS: { key: PublicTab; label: string }[] = [
  { key: "standings", label: "Classifiche" },
  { key: "matches", label: "Partite" },
  { key: "timeline", label: "Cronaca" },
  { key: "season", label: "Stagione" },
  { key: "hall", label: "Albo" },
];

// "Anna", "Anna e Bruno", "Anna, Bruno e Carla"
// Who can win no trophy (fair play) and is worth a word under the table: those who, without the
// rule, would be in the race for the Scudetto, or at the end of the season would have won it.
// Anywhere else in the table nothing changes for the visitor, and nothing is said.
export function suspendedToMention(
  players: Player[],
  standings: { handle: string; name: string; points: number; sb: number; won?: number }[],
  allGames: HistoryGame[],
  gameStates: Record<string, LichessExportGame>,
  out: Set<string>,
  concluded: boolean
): string[] {
  const inPlay = concluded
    ? leadersOf(standings).map((s) => s.handle)
    : (titleRace(players, allGames, gameStates)?.contenders ?? []).map((c) => c.handle);
  return standings.filter((s) => out.has(s.handle.toLowerCase()) && inPlay.includes(s.handle)).map((s) => s.name);
}

const namesList = (names: string[]) =>
  names.length > 1 ? `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]}` : names[0] ?? "";
const ALBO_HREF = publicViewHref("hall");

export function PublicTournamentView({
  config,
  tournamentMeta,
  history,
  gameStates,
  nameOf,
  seasons = [],
  presence,
  movesRead = false,
  pledges,
  onPledged,
}: PublicTournamentViewProps) {
  // The open section lives in the URL hash, so a refresh or a shared link keeps it
  const view = parsePublicView(useHash());
  const activeTab = tabOfView(view);
  const show = (v: PublicView) => {
    window.location.hash = publicViewHref(v);
  };

  // Phones: a swipe to the left, anywhere on the page, opens the next tab, to the right the previous one. The new tab
  // slides in from the side the finger came from, and starts from its top when the tab bar was
  // already stuck at the top of the screen.
  const navRef = useRef<HTMLElement>(null);
  const [slide, setSlide] = useState<SwipeStep | null>(null);
  // Set by a swipe made with the tab bar stuck at the top: the new tab then opens from its top
  const fromTop = useRef(false);
  // Where the tab bar sits in the page when not stuck: under the header and its margin
  const navHome = () => {
    const header = navRef.current?.previousElementSibling;
    if (!header) return 0;
    return header.getBoundingClientRect().bottom + window.scrollY + parseFloat(getComputedStyle(header).marginBottom || "0");
  };
  useSwipeTabs((step) => {
    const next = adjacentTab(TABS.map((t) => t.key), activeTab, step);
    if (!next) return;
    fromTop.current = window.scrollY > navHome() + 1;
    setSlide(step);
    show(next);
  });
  useEffect(() => {
    if (!fromTop.current) return;
    fromTop.current = false;
    // The header changes height between tabs: measured once the new tab is on screen
    window.scrollTo({ top: navHome(), behavior: "instant" as ScrollBehavior });
  }, [activeTab]);
  useEffect(() => {
    if (slide === null) return;
    const timer = window.setTimeout(() => setSlide(null), 300);
    return () => window.clearTimeout(timer);
  }, [slide]);

  const [filterRound, setFilterRound] = useState<string>("all");

  const players = config.players;
  const schedule = useMemo(() => config.schedule ?? [], [config.schedule]);
  // The whole season at once, recomputed only when the games or their results change
  // (not when the visitor switches tab or round filter)
  // Elo del torneo, from the archived seasons and the games of this one (colpacci, awards)
  const elo = useMemo(() => tournamentElo(seasons, players.map((p) => p.handle), history, gameStates, tournamentMeta.seeds), [seasons, players, history, gameStates, tournamentMeta.seeds]);
  const season = useMemo(() => {
    const { standings, crosstable } = computeStandings(players, history, gameStates);
    const noTrophies = outForFairPlay(tournamentMeta.fairPlayAwardsBan, history, gameStates);
    const progress = computeSeasonProgress(history, gameStates, schedule);
    const concluded = progress.total > 0 && progress.finished === progress.total;
    // Created games plus the scheduled ones still to be created on Lichess
    const allGames = withScheduledGames(history, schedule);
    return {
      standings,
      crosstable,
      progress,
      concluded,
      awards: concluded ? computeSeasonAwards(players, history, gameStates, seasons, tournamentMeta.seeds, tournamentMeta.withdrawals, { name: tournamentMeta.masterName, opening: tournamentMeta.masterOpening }, tournamentMeta.fairPlayAwardsBan) : [],
      allGames,
      rounds: [...new Set(allGames.map((g) => g.round))].sort(byRound),
      summits: summitRanks(players, allGames, gameStates),
      race: titleRace(players, allGames, gameStates, noTrophies),
      stats: seasonStats(players, history, gameStates),
      // Who can win no trophy this season (fair play): out of the Scudetto
      noTrophies,
      // Of them, those a sober note under the table names: only when it changes what the visitor sees,
      // that is when they could still finish first (or finished first) and the Scudetto goes elsewhere
      suspended: noTrophies.size === 0 ? [] : suspendedToMention(players, standings, allGames, gameStates, noTrophies, concluded),
      // When the current season is being played: "da novembre 2026", both months once it is over
      currentPeriod: periodLabel(periodOfGames(history, gameStates), true),
    };
  }, [players, history, gameStates, schedule, seasons, tournamentMeta.masterName, tournamentMeta.masterOpening, tournamentMeta.fairPlayAwardsBan]);
  const { standings, crosstable, progress, concluded, awards, allGames, rounds, summits, race, stats, currentPeriod } = season;

  // The season-end celebration takes the place of a calendar holiday while the season is over
  const lastArchivedAt = useMemo(
    () => seasons.reduce<string | undefined>((last, a) => (!last || a.archivedAt > last ? a.archivedAt : last), undefined),
    [seasons]
  );
  const shownHoliday = seasonEndOn(new Date(), progress, lastArchivedAt) ? "season-end" : holiday;
  useEffect(() => {
    showHoliday(shownHoliday);
    return () => showHoliday(holiday);
  }, [shownHoliday]);
  // Cronaca: what happened this season, and what is new since the visitor last opened it
  // Who accepted the rules of this season (lib/pledges.ts)
  const rulesVersionNow = rulesVersion(tournamentMeta);
  const pledgeState = useMemo(() => pledgeStatus(pledges ?? [], tournamentMeta.season, players, rulesVersionNow), [pledges, tournamentMeta.season, players, rulesVersionNow]);
  const activity = useMemo(
    () =>
      currentSeasonActivity({
        season: tournamentMeta.season,
        masterName: tournamentMeta.masterName,
        masterOpening: tournamentMeta.masterOpening,
        masterAnecdotes: tournamentMeta.masterAnecdotes,
        players,
        history,
        gameStates,
        schedule,
        withdrawals: tournamentMeta.withdrawals,
        fairPlayBan: tournamentMeta.fairPlayAwardsBan,
        pledges: pledges ? pledgeState : undefined,
        archives: seasons,
        elo,
      }),
    [tournamentMeta.season, tournamentMeta.masterName, tournamentMeta.masterOpening, tournamentMeta.masterAnecdotes, players, history, gameStates, schedule, tournamentMeta.withdrawals, tournamentMeta.fairPlayAwardsBan, pledgeState, seasons, elo]
  );
  const { lastVisit, seen, markSeen } = useLastVisit();
  useEffect(() => {
    if (view === "timeline") markSeen();
  }, [view, markSeen]);
  const news = seen ? [] : newsSince(activity, lastVisit);
  // Partite: the time of the last move of every game of the season. Its dot works as the cronaca's: it
  // lights at every move made while the visitor is elsewhere, and goes off once the tab is opened. On a
  // first visit nothing is news: the moves are taken as seen once read from Lichess
  const lastMoves = useMemo(() => lastMovesOf(history, gameStates), [history, gameStates]);
  const { seenMoves, markMovesSeen } = useSeenMoves();
  // What had been seen when the tab was opened: the games moved since keep their mark while the tab
  // stays open (and those moving meanwhile get one), until the next visit to it
  const [seenAtOpen, setSeenAtOpen] = useState<SeenMoves | null>(seenMoves);
  const onMatches = useRef(false);
  useEffect(() => {
    if (view === "matches" && !onMatches.current) setSeenAtOpen(seenMoves);
    onMatches.current = view === "matches";
  }, [view, seenMoves]);
  useEffect(() => {
    if (movesRead && (view === "matches" || seenMoves === null)) markMovesSeen(lastMoves);
  }, [view, movesRead, lastMoves, seenMoves, markMovesSeen]);
  const newMoves = newMoveIds(lastMoves, seenMoves).size;
  const movedGames = useMemo(() => newMoveIds(lastMoves, seenAtOpen), [lastMoves, seenAtOpen]);
  // Under the standings: the latest results and moments, a door to the cronaca
  const latest = activity.filter((e) => !FRAME_KINDS.has(e.kind)).slice(0, 3);

  const leader = standings[0] && standings[0].points > 0 ? standings[0] : undefined;
  // Places shared on a full tie (points, Sonneborn-Berger, wins); none before the first game
  const ranks = useMemo(() => sharedRanks(standings), [standings]);
  const started = seasonStarted(standings);
  const champions = reigningChampions(tournamentMeta.winners);
  // Who won the Trofeo Pillsbury last: its medal next to the name, as the crown for the champion
  const pillsburyHolder = reigningPillsbury(seasons);
  // All seasons added up (only once a season has been archived: before, it is just this one)
  const allTime = useMemo(() => {
    if (seasons.length === 0) return null;
    const current = {
      season: tournamentMeta.season,
      standings,
      // After a replacement, who left keeps the games played before it (see ownRows)
      departures: seasonDepartures(tournamentMeta.withdrawals, players, history, gameStates),
      games: archivedGames(history, gameStates),
    };
    const withGames = seasonsWithGames(seasons, { season: tournamentMeta.season, history, gameStates, departures: current.departures });
    const archivedWithGames = withGames.filter((s) => !s.current);
    return {
      rows: allTimeTable(seasons, tournamentMeta.winners, current),
      records: archivedWithGames.length > 0 ? allTimeRecords(withGames, allTimeNameOf(nameOf, seasons), elo) : [],
      // Older seasons were archived without their games: say where the records start
      gamesSince: archivedWithGames.length < seasons.length ? archivedWithGames[0]?.season : undefined,
    };
  }, [seasons, tournamentMeta.season, tournamentMeta.winners, tournamentMeta.withdrawals, players, standings, history, gameStates, nameOf, elo]);
  // Anecdotes of the rounds already started, newest first; the next ones stay a surprise
  const anecdotes = useMemo(() => publishedAnecdotes(tournamentMeta.masterAnecdotes, history), [tournamentMeta.masterAnecdotes, history]);
  // Andata/ritorno: from the official schedule when there is one, otherwise from the games created so far
  const returnStart = returnLegStart(schedule.length > 0 ? schedule : history);
  const scheduleIndex = (g: HistoryGame) =>
    schedule.findIndex((m) => m.round === g.round && m.white === g.white && m.black === g.black);
  // Round order first, then the order of the official schedule
  const filteredGames = (filterRound === "all" ? allGames : allGames.filter((g) => g.round === filterRound))
    .slice()
    .sort((a, b) => {
      const r = byRound(a.round, b.round);
      if (r !== 0) return r;
      const ia = scheduleIndex(a);
      const ib = scheduleIndex(b);
      if (ia === -1 || ib === -1) return ia === ib ? 0 : ia === -1 ? 1 : -1;
      return ia - ib;
    });

  // Default photo only for the original Capablanca season: a new master without a photo shows none
  const masterName = tournamentMeta.masterName ?? "";
  // The main trophy, named after the master ("Scudetto Capablanca")
  const scudetto = scudettoTitle(masterName);
  // The shield of this season's scudetto, in place of the 🏆 on the page
  const seasonScudetto = currentScudetto(tournamentMeta.season, masterName, tournamentMeta.masterColor, seasons);
  const shield = <ScudettoIcon scudetto={seasonScudetto} inline />;
  // A link, a path in the code, or a photo uploaded from the organizer area (read from Firestore)
  const masterPhoto = useImageSrc(
    tournamentMeta.imageUrl || (!masterName || /capablanca/i.test(masterName) ? "assets/capablanca.jpg" : "")
  );
  // The master's opening: a tag on the games that play it, and how many do so far
  const masterFamily = openingFamily(tournamentMeta.masterOpening);
  const masterTag = masterFamily ? { family: masterFamily, surname: masterSurname(masterName) } : undefined;
  const masterOpeningGames = masterFamily
    ? history.filter((g) => playsFamily(stateOf(g, gameStates)?.opening?.name, masterFamily)).length
    : 0;
  const famousGame = tournamentMeta.famousGame?.url ? tournamentMeta.famousGame : undefined;
  const [famousReplay, setFamousReplay] = useState(false);
  // The master's photo, shown large with a tap
  const [photoOpen, setPhotoOpen] = useState(false);
  const days = tournamentMeta.daysPerMove ?? config.defaults.days;
  const rated = tournamentMeta.rated ?? config.defaults.rated;
  // Turni con scadenza (lib/roundDeadline.ts): nothing of it shows while it is off
  const roundDays = roundDeadlinesOn(tournamentMeta) ? tournamentMeta.roundDays! : 0;
  const finalRounds = finalRoundsOf(tournamentMeta);
  const now = Date.now();
  const currentEnd = progress.currentRound ? roundEndOf(tournamentMeta, progress.currentRound) : undefined;

  // Once the last game is over the hero tells who won; until then the round and who leads
  const roundLine = concluded
    ? championText(scudettoContenders(standings, season.noTrophies), scudetto)
    : progress.currentRound
    ? currentEnd !== undefined && !roundExpired(currentEnd, now)
      ? `Turno ${progress.currentRound} in corso, fino a ${formatRoundEnd(currentEnd)}.`
      : `Turno ${progress.currentRound} in corso.`
    : "La stagione sta per cominciare.";
  const leaderLine = concluded ? "" : leaderText(standings);

  return (
    <div className={`public-tournament${slide === 1 ? " slide-next" : slide === -1 ? " slide-prev" : ""}`}>
      {/* Full header on the standings, the overview; a compact one on the other views */}
      <header className={`hero${activeTab === "standings" ? "" : " is-compact"}`}>
        <div className="hero-identity">
          {masterPhoto && (
            <button
              type="button"
              className="hero-portrait"
              onClick={() => show("season")}
              aria-label={`${masterName || "Il maestro della stagione"}: leggi la presentazione`}
            >
              <img src={masterPhoto} alt="" />
            </button>
          )}
          <div className="hero-text">
            <h1 className="hero-title">{tournamentMeta.title}</h1>
            <p className="hero-season">{tournamentMeta.season}</p>
          </div>
        </div>

        <p className="hero-status">
          {roundLine}
          {leaderLine}
        </p>

        {progress.total > 0 && (
          <figure className="season-board">
            <div
              className="season-squares"
              role="img"
              aria-label={`${progress.finished} partite concluse e ${progress.ongoing} in corso su ${progress.total}`}
            >
              {progress.games.map((s, i) => (
                <span key={i} className={`sq sq-${s}`} />
              ))}
            </div>
            <figcaption className="season-legend">
              <span><i className="sq sq-finished" aria-hidden="true" /> {progress.finished} concluse</span>
              {progress.ongoing > 0 && (
                <span><i className="sq sq-ongoing" aria-hidden="true" /> {progress.ongoing} in corso</span>
              )}
              <span><i className="sq sq-pending" aria-hidden="true" /> {progress.total - progress.finished - progress.ongoing} da giocare</span>
            </figcaption>
          </figure>
        )}
        {shownHoliday && <span className="holiday-ground" aria-hidden="true" />}
      </header>

      <nav ref={navRef} className="public-subnav" role="tablist" aria-label="Sezioni del torneo" onKeyDown={onTabListKeyDown}>
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            className={`pub-tab-btn ${activeTab === t.key ? "active" : ""}`}
            role="tab"
            id={`pub-tab-${t.key}`}
            aria-selected={activeTab === t.key}
            tabIndex={activeTab === t.key || (!activeTab && t.key === "standings") ? 0 : -1}
            aria-controls={`pub-panel-${t.key}`}
            onClick={() => show(t.key)}
          >
            {t.label}
            {t.key === "timeline" && news.length > 0 && activeTab !== "timeline" && <span className="switch-dot" role="img" aria-label=", con novità" />}
            {t.key === "matches" && newMoves > 0 && activeTab !== "matches" && (
              <span className="switch-dot" role="img" aria-label={newMoves === 1 ? ", con una mossa nuova" : `, con mosse nuove in ${newMoves} partite`} />
            )}
          </button>
        ))}
      </nav>

      {activeTab === "standings" && (
        <section role="tabpanel" id="pub-panel-standings" aria-labelledby="pub-tab-standings">
          {/* First the trophy, each with its own card: the championship first, the Trofeo Pillsbury next to it */}
          <div className="trophy-switch" role="group" aria-label="Trofeo">
            <button
              type="button"
              className={`trophy-card ${view !== "pillsbury" ? "active" : ""}`}
              aria-pressed={view !== "pillsbury"}
              onClick={() => show("standings")}
            >
              <span className="trophy-card-icon"><ScudettoIcon scudetto={seasonScudetto} /></span>
              <span className="trophy-card-name">{scudetto}</span>
              <span className="trophy-card-desc">Chi fa più punti</span>
            </button>
            <button
              type="button"
              className={`trophy-card trophy-card-pillsbury ${view === "pillsbury" ? "active" : ""}`}
              aria-pressed={view === "pillsbury"}
              onClick={() => show("pillsbury")}
            >
              <span className="trophy-card-icon"><PillsburyIcon size="1em" /></span>
              <span className="trophy-card-name">Trofeo Pillsbury</span>
              <span className="trophy-card-desc">Chi batte le attese</span>
            </button>
          </div>
          {/* Then, for the championship only, how to look at its standings */}
          {view !== "pillsbury" && (
            <div className="view-switch" role="group" aria-label="Vista della classifica">
              <button type="button" className={view === "standings" ? "active" : ""} aria-pressed={view === "standings"} onClick={() => show("standings")}>
                Classifica
              </button>
              <button type="button" className={view === "crosstable" ? "active" : ""} aria-pressed={view === "crosstable"} onClick={() => show("crosstable")}>
                Tabellone
              </button>
            </div>
          )}
        </section>
      )}

      {view === "standings" && (
        <section aria-label="Classifica">
          {race && (
            <p className="title-race" role="status">
              {race.champion ? (
                <>
                  {shield} <strong>{race.champion.name}</strong> vince matematicamente lo {scudetto}: nessuno può più arrivare in testa, con{" "}
                  {race.roundsLeft === 1 ? "un turno" : `${race.roundsLeft} turni`} d'anticipo.
                </>
              ) : (
                <>
                  🏁 <strong>Corsa allo {scudetto}:</strong> possono ancora vincere {namesList(race.contenders.map((c) => c.name))}
                  {" · "}
                  {race.roundsLeft === 1 ? "manca un turno" : `mancano ${race.roundsLeft} turni`}.
                </>
              )}
            </p>
          )}
          {race && race.needs.length > 0 && (
            <div className="title-needs">
              <h2 className="title-needs-heading">Cosa serve per vincere</h2>
              <ul>
                {race.needs.map((n) => (
                  <li key={n.handle}>
                    <strong>{nameOf(n.handle)}</strong>: {needText(n)}.
                  </li>
                ))}
              </ul>
              <p className="note note-sm">Calcolato su quello che può succedere nelle partite rimaste, senza contare lo spareggio.</p>
            </div>
          )}
          <div className="table-responsive">
            <table className="standings-table">
              <thead>
                <tr>
                  <th className="col-rank" scope="col"><span className="sr-only">Posizione</span></th>
                  <th className="sticky-col" scope="col">Giocatore</th>
                  <th className="col-center" scope="col">Punti</th>
                  <th className="col-center" scope="col" title="Partite giocate">G</th>
                  <th className="col-center" scope="col" title="Vinte">V</th>
                  <th className="col-center" scope="col" title="Patte">N</th>
                  <th className="col-center" scope="col" title="Perse">P</th>
                  <th className="col-center" scope="col" title="Spareggio Sonneborn-Berger">SB</th>
                </tr>
              </thead>
              <tbody>
                {standings.map((p, idx) => (
                  <tr key={p.handle} className={leader && ranks[idx] === 1 ? "row-leader" : ""}>
                    <td className="col-rank">
                      <RankCell rank={started ? ranks[idx] : null} points={p.points} tied={started && isTied(ranks, idx)} />
                    </td>
                    <td className="sticky-col">
                      <div className="player-cell">
                        <span className="player-name-line">
                          <a href={playerHref(p.handle)} className="player-name player-page-link">{p.name}</a>
                          {champions?.handles.includes(p.handle.toLowerCase()) && (
                            <a
                              href={ALBO_HREF}
                              className="champion-badge"
                              title={`Campione in carica · ${champions.season}`}
                              aria-label={`Campione in carica, ${champions.season}: vai all'Albo d'Oro`}
                            >
                              👑
                            </a>
                          )}
                          {pillsburyHolder?.handles.includes(p.handle.toLowerCase()) && (
                            <a
                              href={ALBO_HREF}
                              className="champion-badge"
                              title={`Trofeo Pillsbury in carica · ${pillsburyHolder.season}`}
                              aria-label={`Trofeo Pillsbury in carica, ${pillsburyHolder.season}: vai all'Albo d'Oro`}
                            >
                              <PillsburyIcon />
                            </a>
                          )}
                          {withdrawalNote(p.handle, tournamentMeta.withdrawals) && (
                            <span className="withdrawal-tag">{withdrawalNote(p.handle, tournamentMeta.withdrawals)}</span>
                          )}
                        </span>
                        <a
                          href={`https://lichess.org/@/${p.handle}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="player-link"
                        >
                          @{p.handle}
                        </a>
                      </div>
                    </td>
                    <td className="col-points">{p.points}</td>
                    <td className="col-center">{p.played}</td>
                    <td className="col-center">{p.won}</td>
                    <td className="col-center">{p.drawn}</td>
                    <td className="col-center">{p.lost}</td>
                    <td className="col-center stat-sb">{p.sb.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {season.suspended.length > 0 && (
            <p className="note note-top-xs">
              Per questa stagione {namesList(season.suspended)} {season.suspended.length === 1 ? "non concorre" : "non concorrono"} allo {scudetto} e ai premi.
            </p>
          )}
          <p className="note note-top-xs">
            G giocate · V vinte · N patte · P perse. A parità di punti decide lo spareggio Sonneborn-Berger (SB), poi il
            numero di vittorie; chi è pari anche lì condivide la posizione. Tocca un nome per vedere le partite del giocatore.
          </p>
          {latest.length > 0 && (
            <section className="cronaca-teaser" aria-labelledby="cronaca-teaser-title">
              <div className="cronaca-teaser-head">
                <h2 id="cronaca-teaser-title" className="section-heading">Dalla cronaca</h2>
                <a href={publicViewHref("timeline")} className="cronaca-teaser-link">
                  Tutta la cronaca →
                </a>
              </div>
              {/* A short stretch of the cronaca's own line: the moments worth telling keep their emoji */}
              <ol className="timeline-list cronaca-teaser-list">
                {latest.map((e) => (
                  <li key={e.key} className={`timeline-item ${HIGHLIGHT_KINDS.has(e.kind) ? "is-highlight" : "is-card"}`}>
                    {HIGHLIGHT_KINDS.has(e.kind) && <span className="timeline-emoji" aria-hidden="true">{e.emoji}</span>}
                    <p className="timeline-text">
                      <ActivityText event={e} nameOf={nameOf} />
                    </p>
                    <span className="timeline-meta">
                      {e.score && <span className="timeline-score">{e.score}</span>}
                      <span>{new Date(e.at).toLocaleDateString("it-IT", { day: "numeric", month: "short" })}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          )}
          {awards.length > 0 && (
            <div className="awards-section">
              <h2 className="section-heading">I premi della stagione</h2>
              <SeasonAwards awards={awards} />
            </div>
          )}
        </section>
      )}

      {view === "pillsbury" && (
        <PillsburyRace
          players={players}
          elo={elo}
          calendar={allGames}
          history={history}
          gameStates={gameStates}
          withdrawals={tournamentMeta.withdrawals}
          fairPlayBan={tournamentMeta.fairPlayAwardsBan}
          seasons={seasons}
          nameOf={nameOf}
          concluded={concluded}
        />
      )}

      {view === "crosstable" && (
        <section aria-label="Tabellone">
          <div className="table-responsive">
            <table className="crosstable">
              <thead>
                <tr>
                  <th className="col-rank" scope="col"><span className="sr-only">Posizione</span></th>
                  <th className="sticky-col" scope="col">Giocatore</th>
                  {standings.map((_, i) => (
                    <th key={i} className="col-cross" scope="col">{i + 1}</th>
                  ))}
                  <th className="col-center" scope="col">Tot</th>
                </tr>
              </thead>
              <tbody>
                {standings.map((p, rowIdx) => (
                  <tr key={p.handle}>
                    <td className="col-rank"><span className="rank">{rowIdx + 1}</span></td>
                    <td className="sticky-col player-name nowrap">
                      <a href={playerHref(p.handle)} className="player-page-link">{p.name}</a>
                    </td>
                    {standings.map((opp, colIdx) => {
                      const res = crosstable[p.handle]?.[opp.handle] ?? "-";
                      const kind = rowIdx === colIdx ? "self" : crossKind(res);
                      return (
                        <td key={opp.handle} className={`cross-cell ${kind}`}>
                          {kind === "self" ? "" : res}
                        </td>
                      );
                    })}
                    <td className="col-points">{p.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="note note-top-xs">Ogni riga è il risultato del giocatore contro l'avversario della colonna; con andata e ritorno, i due risultati in ordine.</p>
        </section>
      )}

      {activeTab === "matches" && (
        <section role="tabpanel" id="pub-panel-matches" aria-labelledby="pub-tab-matches">
          {view === "matches" && rounds.length > 0 && (
            <div className="filter-row">
              <label htmlFor="filter-round">Turno</label>
              <select
                id="filter-round"
                className="filter-select"
                value={filterRound}
                onChange={(e) => setFilterRound(e.target.value)}
              >
                <option value="all">Tutti ({allGames.length} partite)</option>
                {rounds.map((r) => (
                  <option key={r} value={r}>
                    Turno {r}
                    {returnStart !== undefined ? (isReturnLeg(r, returnStart) ? " (ritorno)" : " (andata)") : ""}
                  </option>
                ))}
              </select>
              <PushToggle players={players} />
            </div>
          )}

          {view !== "matches" ? null : filteredGames.length === 0 ? (
            <p className="note">Le partite compariranno qui quando l'organizzatore pubblica il calendario.</p>
          ) : (
            <MatchesByRound
              games={filteredGames}
              gameStates={gameStates}
              nameOf={nameOf}
              returnStart={returnStart}
              summits={summits}
              presence={presence}
              elo={elo}
              masterTag={masterTag}
              moved={movedGames}
              roundEndOf={(round) => roundEndOf(tournamentMeta, round)}
              expiryDays={config.defaults.expiry}
              now={now}
            />
          )}
        </section>
      )}

      {activeTab === "timeline" && (
        <section role="tabpanel" id="pub-panel-timeline" aria-labelledby="pub-tab-timeline">
          <Timeline
            season={tournamentMeta.season}
            events={activity}
            lastVisit={lastVisit}
            seasons={seasons}
            elo={elo}
            nameOf={nameOf}
            players={players}
          />
        </section>
      )}

      {view === "season" && (
        <section role="tabpanel" id="pub-panel-season" aria-labelledby="pub-tab-season" className="tournament-panel">
          {photoOpen && masterPhoto && (
            <PhotoViewer src={masterPhoto} alt={masterName || "Il maestro della stagione"} onClose={() => setPhotoOpen(false)} />
          )}
          <article className="dossier-card">
            <div className="dossier-row">
              {masterPhoto && (
                <button type="button" className="dossier-photo" onClick={() => setPhotoOpen(true)} aria-label={`Ingrandisci la foto di ${masterName || "il maestro"}`}>
                  <img src={masterPhoto} alt={masterName || "Il maestro della stagione"} className="dossier-photo-img" />
                </button>
              )}
              <div className="dossier-body">
                <p className="dossier-kicker">{tournamentMeta.season} è dedicata a</p>
                <h2 className="dossier-name">{masterName || "un grande maestro"}</h2>
                {tournamentMeta.subtitle && <p className="dossier-subtitle">«{tournamentMeta.subtitle}»</p>}
                <div className="story-text">{formatWhatsAppMarkup(tournamentMeta.description || DEFAULT_TOURNAMENT.description)}</div>
                {currentPeriod && <p className="dossier-period">📅 {currentPeriod[0].toUpperCase() + currentPeriod.slice(1)}</p>}
                {/* The trophy takes the master's name, initial and colour: said here, where the master is */}
                <p className="dossier-opening dossier-scudetto">
                  {shield} Chi vince la stagione conquista lo <strong>{scudetto}</strong>.
                </p>
                {masterTag && (
                  <p className="dossier-opening">
                    <span aria-hidden="true">♞</span> L'apertura {masterTag.surname ? `di ${masterTag.surname}` : "del maestro"}:{" "}
                    <strong>{masterTag.family.label}</strong>
                    {masterOpeningGames > 0
                      ? `, giocata in ${masterOpeningGames === 1 ? "una partita" : `${masterOpeningGames} partite`} finora`
                      : ", ancora nessuno l'ha giocata"}
                    . A fine stagione, il premio <strong>{MASTER_OPENING_TITLE}</strong> va a chi l'ha giocata di più{" "}
                    {masterTag.family.side === "white" ? "con il bianco" : "con il nero"}.
                  </p>
                )}
              </div>
            </div>
          </article>

          {famousGame && (
            <article className="dossier-card famous-game">
              <h2 className="section-heading">La partita di {masterTag?.surname || masterSurname(masterName) || "del maestro"}</h2>
              <p className="famous-game-title">{famousGame.title}</p>
              {famousGame.note && <div className="story-text">{formatWhatsAppMarkup(famousGame.note)}</div>}
              <button type="button" className="secondary famous-game-play" onClick={() => setFamousReplay(true)}>
                ▶ Rivedi la partita
              </button>
              {famousReplay && (
                <GameReplay url={famousGame.url} title={famousGame.title} onClose={() => setFamousReplay(false)} />
              )}
            </article>
          )}

          {anecdotes.length > 0 && (
            <article className="dossier-card">
              <h2 className="section-heading">Gli aneddoti di {masterName || "questa stagione"}</h2>
              <div className="anecdotes">
                {[...anecdotes].reverse().map(({ n, anecdote }, i) => (
                  <details key={n} className="anecdote" open={i === 0}>
                    <summary>
                      <span className="anecdote-n">#{n}</span> {anecdote.title.replace(/[*_]/g, "")}
                    </summary>
                    <div className="anecdote-text">{formatWhatsAppMarkup(anecdote.text)}</div>
                  </details>
                ))}
              </div>
            </article>
          )}

          {stats && (
            <article className="dossier-card">
              <SeasonStatsPanel stats={stats} />
            </article>
          )}

          <p className="note season-rules-link">
            Come si gioca, fair play e ritiri: <a href={publicViewHref("rules")}>leggi il regolamento</a>.
            {pledgeState.accepted.length > 0 && (pledgeState.all ? " Accettato da tutti." : ` Accettato da ${pledgeState.accepted.length} su ${players.length}.`)}
          </p>
        </section>
      )}

      {view === "hall" && (
        <section role="tabpanel" id="pub-panel-hall" aria-labelledby="pub-tab-hall" className="tournament-panel">
          <article className="dossier-card" id="albo-doro">
            <h2 className="section-heading">Albo d'Oro</h2>
            {(tournamentMeta.winners?.length ?? 0) > 0 || seasons.length > 0 ? (
              <SeasonsHistory seasons={seasons} winners={tournamentMeta.winners} title={tournamentMeta.title} />
            ) : (
              <p className="note m-0">Il primo campione sarà scritto qui a fine stagione.</p>
            )}
          </article>

          {allTime && <AllTimeSection rows={allTime.rows} records={allTime.records} gamesSince={allTime.gamesSince} title={tournamentMeta.title} />}

        </section>
      )}

      {view === "rules" && (
        <section aria-label="Regolamento" className="tournament-panel">
          <article className="rules-box">
            <h2 className="section-heading">Regolamento</h2>

            <details className="rules-section" open>
              <summary className="rules-heading">Come funziona</summary>
              <div className="rules-text">{tournamentMeta.howItWorks || DEFAULT_TOURNAMENT.howItWorks}</div>
            </details>

            {/* What is at stake: the two trophies. The other awards are for fun and not announced here:
                L'allievo is told on the season tab, next to the master's opening */}
            <details className="rules-section" open>
              <summary className="rules-heading">Trofei</summary>
              <ul className="rules-list">
                <li>
                  {shield} <strong>{scudetto}:</strong> a chi fa più punti a fine stagione; a
                  pari punti decide lo spareggio Sonneborn-Berger. Ogni stagione lo Scudetto prende il nome del suo maestro.
                </li>
                <li>
                  <PillsburyIcon /> <strong>Trofeo Pillsbury:</strong> a chi batte di più le proprie attese.{" "}
                  <a href={publicViewHref("pillsbury")}>Come funziona</a>.
                </li>
              </ul>
            </details>

            <details className="rules-section" open>
              <summary className="rules-heading">Fair play</summary>
              <div className="rules-text">{tournamentMeta.fairPlayText || DEFAULT_TOURNAMENT.fairPlayText}</div>
            </details>

            <details className="rules-section" open>
              <summary className="rules-heading">Ritiri</summary>
              <div className="rules-text">{tournamentMeta.withdrawalText || DEFAULT_TOURNAMENT.withdrawalText}</div>
            </details>

            <details className="rules-section" open>
              <summary className="rules-heading">Partite su Lichess</summary>
              <ul className="rules-list">
              <li>
                <strong>Tempo:</strong> {days} {days === 1 ? "giorno" : "giorni"} per mossa, in modalità corrispondenza.
              </li>
              {roundDays > 0 && (
                <li>
                  <strong>Turni:</strong> ogni turno dura {roundDays} giorni. Allo scadere parte il successivo, e chi non ha
                  finito continua la sua partita: la scadenza non decide nessun risultato. Nessuno però gioca più di {MAX_OPEN_GAMES}{" "}
                  partite insieme: se ne avrebbe una in più, il turno successivo parte quando ne chiude una.
                  {finalRounds > 0 &&
                    ` Nelle ultime ${finalRounds === 1 ? "giornata" : `${finalRounds} giornate`} invece un turno comincia quando sono finite tutte le partite dei turni prima.`}
                </li>
              )}
              <li>
                {rated ? (
                  <><strong>Rated:</strong> le partite contano per il tuo Elo Lichess.</>
                ) : (
                  <><strong>Amichevoli:</strong> le partite non contano per il tuo Elo Lichess.</>
                )}
              </li>
              </ul>
            </details>

            {pledges && players.length > 0 && (
              <PledgeBox season={tournamentMeta.season} status={pledgeState} version={rulesVersionNow} onPledged={onPledged} />
            )}
          </article>
        </section>
      )}
    </div>
  );
}
