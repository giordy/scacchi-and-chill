import { HistoryGame, LichessExportGame } from '../types';
import { extractGameId } from './utils';
import { byRound, stateOf } from './games';
import { playersOnBoard } from './tournamentElo';

export interface FlaggedAccount {
  handle: string;
  tosViolation: boolean;
  disabled: boolean;
}

// Active participants whose Lichess account is marked tosViolation or disabled, excluding players
// who have already withdrawn or been excluded from the tournament.
export function openFlaggedAccounts(flagged: FlaggedAccount[], withdrawals: { handle: string }[]): FlaggedAccount[] {
  const left = new Set(withdrawals.map((w) => w.handle.toLowerCase()));
  return flagged.filter((a) => (a.tosViolation || a.disabled) && !left.has(a.handle.toLowerCase()));
}

export interface CheatCase {
  id: string; // Lichess game id
  url: string;
  round: string;
  white: string;
  black: string;
  handle: string; // the player Lichess found at fault (the loser of the game)
  opponent: string;
  count: number; // games closed for cheating of this player so far, this one included
}

// Games closed by Lichess with "cheat detected", in round order. Lichess gives the win to the
// other player, so the player at fault is the loser: who played the game on Lichess, by their
// account. After a replacement the calendar gives the substitute the games of who left (and the
// other way round): neither carries the other's fault.
export function cheatCases(history: HistoryGame[], gameStates: Record<string, LichessExportGame>): CheatCase[] {
  const seen = new Map<string, number>();
  const cases: CheatCase[] = [];
  [...history].sort((a, b) => byRound(a.round, b.round)).forEach((g) => {
    const id = extractGameId(g.url);
    const s = stateOf(g, gameStates);
    if (!id || s?.status !== 'cheat' || !s.winner) return;
    // The calendar's spelling when the account is one of the two, the Lichess account otherwise
    const board = playersOnBoard(g, s, [g.white, g.black]);
    const handle = s.winner === 'white' ? board.black : board.white;
    const opponent = s.winner === 'white' ? board.white : board.black;
    const key = handle.toLowerCase();
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    cases.push({ id, url: g.url, round: g.round, white: board.white, black: board.black, handle, opponent, count });
  });
  return cases;
}

// From the season after the one it was decided in, a game closed for cheating also costs every
// trophy of the season: the Scudetto, the Trofeo Pillsbury and the awards. The player stays in the
// standings with their points; the trophies go to the first of the others. Said in the rules: the
// sentence goes in when that season is closed (lib/seasonClose.ts).
export const AWARDS_BAN_RULE =
  "Per tutta la stagione non può vincere lo Scudetto, il Trofeo Pillsbury né gli altri premi: resta in classifica con i suoi punti e gioca solo per la gloria.";
const FIRST_PENALTY = "perde la partita e i punti del turno.";

// The fair play rules with the sentence: after the penalty of a first time, or at the end
export function withAwardsBanRule(text: string): string {
  if (text.includes(AWARDS_BAN_RULE)) return text;
  if (text.includes(FIRST_PENALTY)) return text.replace(FIRST_PENALTY, `${FIRST_PENALTY} ${AWARDS_BAN_RULE}`);
  return text.trim() ? `${text.trimEnd()}\n• ${AWARDS_BAN_RULE}` : text;
}

// The private fair-play check (Giocatori -> Controllo fair play, lib/engineMatch.ts): decided during
// Stagione 2, said in the rules from the next season on, so that everyone knows before accepting them.
// It runs only on a doubt, and decides nothing: Lichess does. The sentence goes in when a season is
// closed (lib/seasonClose.ts), last, after the one on doubts written privately to the organizer
export const ENGINE_CHECK_RULE =
  "Se c’è un dubbio, l’organizzatore può analizzare con un motore le partite già finite e confrontarle con quelle degli altri giocatori; se i numeri lo giustificano, ne parla in privato con il giocatore e può chiedere una verifica a Lichess, che decide.";

export function withEngineCheckRule(text: string): string {
  if (text.includes(ENGINE_CHECK_RULE)) return text;
  return text.trim() ? `${text.trimEnd()}\n• ${ENGINE_CHECK_RULE}` : text;
}

// Who was excluded because Lichess closed the account or marked it for breaking its rules (the
// verdict, not a player's report) comes back only if Lichess clears it, and never with another
// account: decided during Stagione 2, in the rules from the next season. It goes right after the rule
// that excludes, else at the end
export const RETURN_RULE =
  "Chi viene escluso perché Lichess ha chiuso il suo account o lo ha contrassegnato per violazione delle regole può tornare nel torneo solo se Lichess lo riabilita; non può partecipare con un altro account.";
// An earlier wording ("segnalato" reads as a player's report): replaced where found
const RETURN_RULE_BEFORE =
  "Chi viene escluso perché Lichess ha chiuso o segnalato il suo account può tornare nel torneo solo se Lichess lo riabilita; non può partecipare con un altro account.";

export function withReturnRule(text: string): string {
  if (text.includes(RETURN_RULE)) return text;
  if (text.includes(RETURN_RULE_BEFORE)) return text.replace(RETURN_RULE_BEFORE, RETURN_RULE);
  if (!text.trim()) return text;
  const lines = text.split('\n');
  const at = lines.findIndex((l) => l.includes('escluso dal torneo'));
  if (at < 0) return `${text.trimEnd()}\n• ${RETURN_RULE}`;
  return [...lines.slice(0, at + 1), `• ${RETURN_RULE}`, ...lines.slice(at + 1)].join('\n');
}

// The rule that excludes counts a marked account as a closed one: Lichess usually marks a cheater's
// account for breaking its rules rather than closing it. Said in the rules from the next season, once
export const MARKED_ACCOUNT = 'o lo contrassegna per violazione delle regole';

export function withMarkedAccountRule(text: string): string {
  return text.replace(/(se Lichess chiude l['’]account)(?! o lo contrassegna)/, `$1 ${MARKED_ACCOUNT}`);
}

// Who can win no trophy this season, by lower-case handle: nobody until the rule applies
export function outForFairPlay(
  ban: boolean | undefined,
  history: HistoryGame[],
  gameStates: Record<string, LichessExportGame>
): Set<string> {
  return new Set(ban ? cheatCases(history, gameStates).map((c) => c.handle.toLowerCase()) : []);
}

// The rows of a table that can win the Scudetto, in its order: the champion is the first of them
export function scudettoContenders<T extends { handle: string }>(rows: T[], out: Set<string>): T[] {
  return out.size === 0 ? rows : rows.filter((r) => !out.has(r.handle.toLowerCase()));
}
