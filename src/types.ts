export interface Player {
  handle: string;
  name: string;
}

export interface GamePair {
  white: string;
  black: string;
  url: string;
}

export interface HistoryGame {
  round: string;
  white: string;
  black: string;
  url: string;
  createdAt?: number;
  // Stato della partita su Lichess, salvato in Firestore dal pulsante "Sincronizza"
  lichess?: LichessExportGame;
  // The result the organizer decided, in place of Lichess' (lib/decisions.ts)
  decision?: GameDecision;
  // The key moments, saved by the GitHub Action once the game is over (lib/analysis.ts)
  analysis?: GameAnalysis;
}

// A key moment of a game (scripts/analysis.mjs): a move where the game turned, or a player's best move.
// before/after: the mover's winning chances (0-100) before and after the move
export interface AnalysisMoment {
  ply: number; // 1 = White's first move
  color: 'white' | 'black';
  san: string; // the move played, in English SAN as Lichess writes it
  uci: string;
  fen: string; // the position before the move
  bestSan?: string; // a turn: the engine's move in its place
  bestUci?: string;
  before?: number;
  after?: number;
  gap?: number; // a best move: how much worse the next best was
  // The facts behind the moment (scripts/moveFacts.mjs), from version 3 of the analysis
  move?: MoveFacts; // the move played
  bestMove?: MoveFacts; // a turn: the engine's move in its place
  reply?: MoveFacts & { san: string; played?: boolean }; // a turn: the opponent's best answer, and whether they played it
  gain?: number; // material won along the engine's line: by the opponent after a turn, by the player after a best move
  mate?: number; // a mate in so many moves: for the opponent after a turn, for the player after a best move
  sacrifice?: boolean; // a best move giving material away
  alt?: { gain?: number; mate?: number }; // a best move: what the next best would have cost
  won?: boolean; // a mate missed: the player won all the same
  taken?: boolean; // a chance: the opponent took it
}

// A move as the key moments tell it: the piece (p, n, b, r, q, k), where it goes, what it takes
export interface MoveFacts {
  piece: string;
  to?: string;
  capture?: string;
  check?: boolean;
  castle?: boolean;
  promotion?: string;
}

export interface GameAnalysis {
  v: number;
  id: string; // the Lichess game analysed
  engine?: string;
  skipped?: string; // why there is no analysis (moves that do not make a game)
  curve?: number[]; // White's winning chances in each position, the start included
  turns?: AnalysisMoment[];
  swings?: number; // the turns found, before keeping the three biggest
  best?: AnalysisMoment[];
  finish?: AnalysisMoment; // the move that gave checkmate
  promotions?: AnalysisMoment[]; // each player's first promotion
  missed?: AnalysisMoment[]; // a mate missed (bestSan, mate: in so many moves, won: the game all the same)
  chances?: AnalysisMoment[]; // a drop that was no turn: a chance given to the opponent (taken: whether they took it)
  phases?: { middle?: number; end?: number }; // plies where the middlegame and the endgame begin
}

// The result of a game: 0-0 is the organizer's only, both lose (e.g. a game neither player started)
export type GameResult = '1-0' | '0-1' | '½-½' | '0-0';

// A result decided by the organizer (lib/decisions.ts): it wins over the game on Lichess, which may
// still be open there. Counts for the standings, not for the Elo del torneo (see decidedAtTable)
export interface GameDecision {
  result: GameResult;
  at: number; // when it was decided, ms: the end of the game for the cronaca and the order of results
  // The organizer's reason is not here: the games are public. It lives in the private document
  // private/decisionNotes (firebaseService readDecisionNotes)
}

export interface GameRules {
  noRematch: boolean;
  noGiveTime: boolean;
  noClaimWin: boolean;
  noEarlyDraw: boolean;
  [key: string]: boolean;
}

export interface Settings {
  token: string;
  days: number;
  expiry: number;
  rated: boolean;
  rules: GameRules;
}

export interface MessageTemplates {
  header: string;
  game: string;
  bye: string;
  footer: string;
  // Turni con scadenza (lib/roundDeadline.ts): when the round ends, and the games of earlier rounds still open
  roundEnd?: string;
  carryOver?: string;
  [key: string]: string | undefined;
}

export interface TypeLabels {
  rated: string;
  casual: string;
}

export interface StatusPhrases {
  header: string[];
  ongoing: string[];
  win: string[];
  draw: string[];
  aborted: string[];
  pending: string[];
  footer: string[];
  closing?: string[];
  upset?: string[]; // colpaccio line under a win
  upsetDraw?: string[]; // colpaccio line under a draw
  summit?: string[]; // scontro al vertice line under the players
  roundEndHeader?: string[];
  infoLine?: string;
  infoLink?: string;
  [key: string]: string | string[] | undefined;
}

// A planned game: never carries a Lichess link, which is created only when the round starts
export interface ScheduledMatch {
  round: string;
  white: string;
  black: string;
}

// A podium place below the champion; a shared place uses up the next (two seconds, no third)
export interface PodiumPlace {
  handle: string;
  name: string;
  place: 1 | 2 | 3; // 1 only for a co-champion
}

export interface SeasonWinner {
  season: string; // es. "Stagione 1"
  name: string; // es. "Fabio"
  handle: string; // es. "fsgach"
  start?: string; // first month of the season, "2026-11" (see lib/period.ts)
  end?: string; // last month, "2027-03"
  year?: string; // older entries only: the year, shown when there is no period
  notes?: string;
  podium?: PodiumPlace[]; // the other medals of the season
}

// An anecdote about the master of the season (see lib/masterAnecdotes.ts)
export interface MasterAnecdote {
  title: string;
  text: string; // WhatsApp markup: *bold*, _italic_
}

// A player who left during the season (see lib/withdrawals.ts and the "Ritiri" rule)
export interface Withdrawal {
  handle: string;
  name: string;
  at: string; // ISO date
  played: number; // games played when leaving
  total: number; // games of the season
  // annulled: under half played, every game annulled; forfeit: from half on, the games left are
  // won by the opponents; replaced: a substitute took the place and the games left
  mode: 'annulled' | 'forfeit' | 'replaced';
  forfeits?: ScheduledMatch[];
  replacedBy?: Player;
  // A substitute found after the withdrawal was registered (lib/withdrawals.ts addLateSubstitute): a
  // replacement listed after it, for the same player, playing from this round on. The rounds before
  // stay as they are; the substitute is out of the Trofeo Pillsbury
  late?: true;
  fromRound?: string;
  // Players and calendar before the withdrawal, to undo it (not for a replacement made with the
  // withdrawal); for a late substitute also the forfeits the withdrawal had before it
  undo?: { players: Player[]; schedule: ScheduledMatch[]; forfeits?: ScheduledMatch[] };
}

export interface FamousGame {
  url: string;
  title: string;
  note?: string;
}

// When a round ends (lib/roundDeadline.ts): midnight in Italy after its last day
export interface RoundEnd {
  round: string;
  at: number; // ms
}

export interface TournamentMeta {
  title: string;
  season: string;
  subtitle?: string;
  imageUrl?: string;
  masterName?: string;
  // Key of the master's opening family (lib/masterOpening.ts), '' or missing when none is chosen
  masterOpening?: string;
  // Colour of the season's scudetto (lib/scudetto.ts), '' or missing to let the site choose it
  masterColor?: string;
  // A famous game of the master, replayed in the Stagione tab: a Lichess game (imported or from its
  // masters database), with a title such as "Capablanca – Marshall, New York 1918"; url '' when none
  famousGame?: FamousGame;
  description: string;
  howItWorks?: string;
  fairPlayText?: string;
  // From the season after the one it was decided in (set when that season is closed): who has a game
  // closed by Lichess for cheating can win no trophy: Scudetto, Trofeo Pillsbury, awards (lib/fairPlay.ts)
  fairPlayAwardsBan?: boolean;
  withdrawalText?: string; // rules for a player who leaves during the season
  withdrawals?: Withdrawal[];
  masterAnecdotes?: MasterAnecdote[]; // one per round, in order
  // Lichess parameters shown in the public rules (and used to create the challenges)
  daysPerMove?: number;
  rated?: boolean;
  // Turni con scadenza (lib/roundDeadline.ts): how many days a round lasts; missing or 0 when off
  roundDays?: number;
  // The end each round got when its challenges were created (or as the organizer moved it)
  roundEnds?: RoundEnd[];
  // Ultime giornate (lib/roundDeadline.ts): how many of the last rounds start only once the rounds
  // before are over; missing or 0 when off. Only with the deadlines on
  finalRoundsWait?: number;
  // Partite troppo lunghe (lib/overdue.ts): the organizer is told of a game not over this many days
  // after the start of its round; missing or 0 when off. A notice for the organizer, not a rule
  overdueDays?: number;
  winners?: SeasonWinner[];
  // Every player who ever took part, with the name shown on the site (see lib/roster.ts)
  roster?: Player[];
  // Where the esordienti of this season start in the Elo del torneo (see lib/seeds.ts): fixed once each
  seeds?: EloSeed[];
}

// The starting rating of an esordiente in the Elo del torneo, from their Lichess rating 30 days before
// their first game of the season, moved onto the tournament's scale (see lib/seeds.ts). Fixed once.
export interface EloSeed {
  handle: string;
  rating: number | null; // on the tournament's scale; null: no reliable Lichess rating (an esordiente as before)
  date: string; // "2026-09-08": the day the Lichess rating is taken from
  perf?: 'correspondence' | 'classical' | 'rapid' | 'blitz'; // the kind of Lichess rating used
  lichess?: number; // that Lichess rating
  offset?: number; // the correction of scale, from the regulars
  mean?: number; // the regulars' mean Elo del torneo: rating = mean + (lichess + offset - mean) / 2, within the regulars
  rule?: number; // the rule it was computed with (see SEED_RULE in lib/seeds.ts)
  sigma?: number; // how sure the rating is: its standard deviation, in Elo points (see seedSigma in lib/seeds.ts)
  reason?: string; // without a rating: why, in words for the organizer
  // What it was computed from, to check it: the player's reliable Lichess ratings on that day, and each
  // regular's Elo del torneo at the start of the season with their reliable Lichess ratings that day
  ratings?: Partial<Record<NonNullable<EloSeed['perf']>, number>>;
  regulars?: { handle: string; elo: number; ratings: Partial<Record<NonNullable<EloSeed['perf']>, number>> }[];
}

export interface AppConfig {
  tournament?: TournamentMeta;
  players: Player[];
  schedule?: ScheduledMatch[];
  defaults: {
    days: number;
    expiry: number;
    rated: boolean;
    rules: GameRules;
  };
  messageTemplates: MessageTemplates;
  typeLabels: TypeLabels;
  challengeName: string;
  numberEmojis: string[];
  statusPhrases: StatusPhrases;
}

export interface NoticeState {
  kind: 'ok' | 'err' | 'warning';
  text: string;
  items?: string[];
}

export interface LichessExportPlayer {
  user?: {
    id?: string;
    name?: string;
    flair?: string; // Lichess flair, e.g. "food-drink.rice-ball"
  };
  rating?: number; // at the start of the game
  provisional?: boolean; // shown as "1500?" on Lichess
}

export interface LichessExportGame {
  id: string;
  status: string;
  winner?: 'white' | 'black';
  players?: {
    white?: LichessExportPlayer;
    black?: LichessExportPlayer;
  };
  moves?: string;
  lastFen?: string;
  daysPerTurn?: number;
  speed?: string; // "correspondence", "blitz"...
  variant?: string; // "standard", "chess960"...
  lastMoveAt?: number;
  createdAt?: number;
  opening?: {
    name?: string;
  };
  // Plies where middlegame and endgame begin (requested with division=true); missing keys = not reached
  division?: {
    middle?: number;
    end?: number;
  };
}

export interface PlayerStanding {
  handle: string;
  name: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  points: number;
  rating?: string | number | null;
  anecdote?: string;
}

export interface BackupData {
  version: string;
  exportedAt: string;
  tournament?: TournamentMeta;
  players?: Player[];
  schedule?: ScheduledMatch[];
  history?: HistoryGame[];
  seasons?: SeasonArchive[];
  settings?: Omit<Settings, "token">;
  anecdotes?: Record<string, string>;
  media?: Record<string, string>; // uploaded photos by id (see lib/media.ts): compressed JPEG data URLs
  // The key moments of the archived seasons' games, by Lichess id (tournaments/<id>/analyses)
  analyses?: Record<string, GameAnalysis>;
}


// Final snapshot of a finished season, saved in tournaments/{id}/seasons/{seasonId}
export interface SeasonArchiveStanding {
  handle: string;
  name: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  points: number;
  sb: number;
}

export interface SeasonArchive {
  id: string;
  season: string;
  title: string;
  masterName?: string;
  imageUrl?: string;
  masterOpening?: string; // key of the master's opening family, when one was chosen
  masterColor?: string; // colour of the scudetto, when the organizer chose one (see lib/scudetto.ts)
  famousGame?: FamousGame;
  archivedAt: string; // ISO date
  start?: string; // first month of the season, "2026-11"
  end?: string; // last month
  standings: SeasonArchiveStanding[];
  gamesPlayed: number;
  champion?: { handle: string; name: string; points: number };
  // Who could win no trophy that season (fair play, lib/fairPlay.ts), lower-case handles: the champion
  // and the podium are the first of the others
  noTrophies?: string[];
  awards?: SeasonAward[];
  // Who left during the season, and who took their place (see lib/departures.ts)
  departures?: SeasonDeparture[];
  // The scored games, kept for all-time head-to-heads and records (missing on seasons closed
  // before they were saved)
  games?: ArchivedGame[];
  // Where its esordienti started in the Elo del torneo (missing on seasons closed before seeds existed)
  seeds?: EloSeed[];
  // The final race for the Trofeo Pillsbury, best first (see lib/pillsbury.ts, pillsburyStandings):
  // missing on seasons closed before it was saved, and when the trophy was suspended
  pillsbury?: PillsburyEntry[];
}

// One player in the final race for the Trofeo Pillsbury
export interface PillsburyEntry {
  handle: string;
  points: number; // made in the games that count
  played: number;
  objective: number; // the points the Elo expected from those games, exact (Forecast.expectedSoFar)
  spread: number; // how much points - objective could be by chance alone (Forecast.spread)
  score: number; // (points - objective) / spread: the order of the race
  place: number; // shared on a tie
  winner?: true;
  newcomer?: true; // an esordiente: the objective was the strongest regular's (Forecast.newcomer)
}

// A player who left an archived season: shown as a note under its table, and as "al posto di"
// in the substitute's career
export interface SeasonDeparture {
  handle: string;
  name: string;
  mode: Withdrawal['mode'];
  replacedBy?: Player;
  // First round the substitute played: the games of the substitute before it were played by who
  // left (the archive gives them to the substitute, as the standings do). Kept for the Elo del torneo.
  fromRound?: string;
  // The same for seasons archived without the rounds of the games: the substitute's games that
  // ended before this day ("2026-03-10") were played by who left. Set by hand, once.
  fromDate?: string;
  // A substitute found after the withdrawal, which is listed before it (see Withdrawal.late)
  late?: true;
}

// A scored game of an archived season: just enough for head-to-heads and records (see lib/allTime.ts)
export interface ArchivedGame {
  round: string;
  white: string;
  black: string;
  result: GameResult;
  id?: string; // Lichess game id; none for a game won by forfeit
  status?: string; // Lichess status: mate, resign, outoftime, draw... or forfeit, decided, doubleLoss
  plies?: number; // half-moves played
  end?: number; // last move, ms
  whiteRating?: number; // Lichess ratings at the start of the game
  blackRating?: number;
  provisional?: boolean; // either rating was provisional
  opening?: string;
}

// A light-hearted end-of-season award (see lib/awards.ts)
export interface SeasonAward {
  id: string;
  emoji: string;
  title: string;
  description: string;
  winners: { handle: string; name: string }[];
  detail: string; // e.g. "3 vittorie col matto"
  games?: string[]; // Lichess ids of the games the award is about, when they are few
}
