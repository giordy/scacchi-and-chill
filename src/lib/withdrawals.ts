import { applyDecisions } from './decisions';
import { HistoryGame, LichessExportGame, Player, ScheduledMatch, Withdrawal } from '../types';
import { gameProgress } from './progress';
import { byRound, isVoid, stateOf } from './games';

const same = (a: ScheduledMatch, b: ScheduledMatch) => a.round === b.round && a.white === b.white && a.black === b.black;
const involves = (g: { white: string; black: string }, handle: string) => g.white === handle || g.black === handle;

export interface WithdrawalPlan {
  played: number; // finished games that count
  total: number; // all the games of the player this season (calendar plus games created outside it)
  mode: 'annulled' | 'forfeit'; // the half rule: under half annulled, from half on forfeits
  open: ScheduledMatch[]; // games not finished yet: forfeits, or to hand to a substitute
  created: HistoryGame[]; // the open games already created on Lichess
}

// What the half rule gives for a player leaving now. The half is of the place in the standings: a
// substitute who leaves counts the games played before them by who they replaced (all of them,
// along a chain of substitutes), as the standings and an annulment do.
export function planWithdrawal(
  handle: string,
  history: HistoryGame[], // the games as stored
  schedule: ScheduledMatch[],
  gameStates: Record<string, LichessExportGame>,
  withdrawals?: Withdrawal[] // the season's earlier withdrawals
): WithdrawalPlan {
  // The games still on Lichess are those stored under the player's own name
  const created = history.filter((g) => involves(g, handle)).filter((g) => {
    const s = stateOf(g, gameStates);
    return !(gameProgress(s) === 'finished' && !isVoid(s));
  });
  const mine = applyWithdrawals(history, withdrawals).filter((g) => involves(g, handle));
  // Aborted games did not happen: they stay open like the ones never started
  const done = mine.filter((g) => {
    const s = stateOf(g, gameStates);
    return gameProgress(s) === 'finished' && !isVoid(s);
  });
  const all: ScheduledMatch[] = [
    ...schedule.filter((m) => involves(m, handle)),
    ...mine.filter((g) => !schedule.some((m) => same(m, g))).map(({ round, white, black }) => ({ round, white, black })),
  ];
  const played = done.length;
  const total = all.length;
  const open = all.filter((m) => !done.some((g) => same(m, g)));
  return { played, total, mode: played * 2 < total ? 'annulled' : 'forfeit', open, created };
}

// The season as the standings must see it, from the stored games, the results decided by the organizer
// (lib/decisions.ts) and the withdrawals:
// - annulled: every game of the player is dropped;
// - forfeit: the games left become wins for the opponents (no Lichess link);
// - replaced: the substitute takes over the games already played by the player who left.
export function applyWithdrawals(history: HistoryGame[], withdrawals: Withdrawal[] | undefined): HistoryGame[] {
  let out = applyDecisions(history);
  (withdrawals ?? []).forEach((w) => {
    if (w.mode === 'annulled') {
      out = out.filter((g) => !involves(g, w.handle));
    } else if (w.mode === 'forfeit') {
      const forfeits = w.forfeits ?? [];
      out = [
        ...out.filter((g) => !forfeits.some((f) => same(f, g))),
        ...forfeits.map((f) => ({
          ...f,
          url: '',
          lichess: { id: '', status: 'forfeit', winner: f.white === w.handle ? ('black' as const) : ('white' as const) },
        })),
      ];
    } else if (w.replacedBy) {
      const to = w.replacedBy.handle;
      out = out.map((g) =>
        involves(g, w.handle)
          ? { ...g, white: g.white === w.handle ? to : g.white, black: g.black === w.handle ? to : g.black }
          : g
      );
    }
  });
  return out;
}

// Label next to a name in the standings
export function withdrawalNote(handle: string, withdrawals: Withdrawal[] | undefined): string | undefined {
  const list = withdrawals ?? [];
  if (list.some((w) => w.mode === 'forfeit' && w.handle === handle)) return 'ritirato';
  const sub = list.find((w) => w.mode === 'replaced' && w.replacedBy?.handle === handle);
  return sub ? `subentrato a ${sub.name}` : undefined;
}

const rename = (m: ScheduledMatch, from: string, to: string): ScheduledMatch => ({
  ...m,
  white: m.white === from ? to : m.white,
  black: m.black === from ? to : m.black,
});

export interface WithdrawalChanges {
  withdrawal: Withdrawal;
  players: Player[];
  schedule: ScheduledMatch[];
  deleteGames: HistoryGame[]; // open games on Lichess that leave the tournament
}

// The data changes of a withdrawal, as one pure step: the caller saves them
export function withdrawPlayer(
  player: Player,
  plan: WithdrawalPlan,
  players: Player[],
  schedule: ScheduledMatch[],
  substitute?: Player,
  now: Date = new Date()
): WithdrawalChanges {
  const base = { handle: player.handle, name: player.name, played: plan.played, total: plan.total, at: now.toISOString() };
  const undo = { players, schedule };
  if (substitute) {
    // The substitute takes the place: same position in the list, the open games renamed;
    // games already created on Lichess must be created again for the substitute
    const renamed = plan.open.map((m) => rename(m, player.handle, substitute.handle));
    const kept = schedule.filter((m) => !plan.open.some((o) => same(o, m)));
    return {
      withdrawal: { ...base, mode: 'replaced', replacedBy: substitute },
      players: players.map((p) => (p.handle === player.handle ? substitute : p)),
      schedule: [...kept, ...renamed],
      deleteGames: plan.created,
    };
  }
  const leftSchedule = schedule.filter((m) => !plan.open.some((o) => same(o, m)));
  if (plan.mode === 'annulled') {
    return {
      withdrawal: { ...base, mode: 'annulled', undo },
      players: players.filter((p) => p.handle !== player.handle),
      // Every game of the player leaves the calendar, played ones too: they no longer count
      schedule: schedule.filter((m) => !involves(m, player.handle)),
      deleteGames: [],
    };
  }
  return {
    withdrawal: { ...base, mode: 'forfeit', forfeits: plan.open, undo },
    players,
    schedule: leftSchedule,
    deleteGames: [],
  };
}

// ---------- A substitute found later ----------
// A player withdrew, and only later, maybe rounds later, someone takes the place. The half rule of the
// withdrawal stands: under half (annulled) the substitute starts from 0 points; from half on
// (forfeit) the substitute takes the place in the standings, points included. Either way the
// substitute plays only from a round on (the first not created yet, unless the organizer picks an
// earlier one): the rounds before stay as they are, forfeits included, so nobody plays a backlog.
// Kept as a replacement listed after the withdrawal (late), so the standings, the archive and the Elo
// del torneo read it as any replacement: renaming the place's games gives the substitute what the
// place kept (nothing after an annulment).

// The games of the place the substitute could play, in calendar order: under half, the calendar
// games of who left with no game on Lichess; from half on, the games given by forfeit
export function lateSubstituteMatches(w: Withdrawal, history: HistoryGame[]): ScheduledMatch[] {
  const list =
    w.mode === 'forfeit'
      ? w.forfeits ?? []
      : w.mode === 'annulled'
        ? (w.undo?.schedule ?? []).filter((m) => involves(m, w.handle) && !history.some((g) => same(g, m)))
        : [];
  return [...list].sort((a, b) => byRound(a.round, b.round));
}

// Whether a withdrawal can still get a substitute: not a replacement, and none came for it yet
export function canAddLateSubstitute(withdrawals: Withdrawal[], index: number, history: HistoryGame[]): boolean {
  const w = withdrawals[index];
  if (!w || w.mode === 'replaced') return false;
  if (withdrawals.slice(index + 1).some((x) => x.mode === 'replaced' && x.handle === w.handle)) return false;
  return lateSubstituteMatches(w, history).length > 0;
}

// The round the substitute starts from unless the organizer says otherwise: the first of the place's
// games whose round has nothing created on Lichess yet (else the first one)
export function lateSubstituteStart(matches: ScheduledMatch[], history: HistoryGame[]): string | undefined {
  const rounds = [...new Set(matches.map((m) => m.round))].sort(byRound);
  return rounds.find((r) => !history.some((g) => g.round === r)) ?? rounds[0];
}

export interface LateSubstitution {
  withdrawals: Withdrawal[];
  players: Player[];
  schedule: ScheduledMatch[];
}

// The data changes of a late substitute, as one pure step: the caller saves them
export function addLateSubstitute(
  withdrawals: Withdrawal[],
  index: number,
  players: Player[],
  schedule: ScheduledMatch[],
  history: HistoryGame[],
  substitute: Player,
  fromRound: string,
  now: Date = new Date()
): LateSubstitution {
  const w = withdrawals[index];
  const from = (m: ScheduledMatch) => byRound(m.round, fromRound) >= 0;
  const taken = lateSubstituteMatches(w, history)
    .filter(from)
    .map((m) => rename(m, w.handle, substitute.handle));
  const updated: Withdrawal = w.mode === 'forfeit' ? { ...w, forfeits: (w.forfeits ?? []).filter((m) => !from(m)) } : w;
  // From half on who left is still in the list: the substitute takes that place. Under half they
  // were taken out: the substitute comes in where they stood
  let nextPlayers: Player[];
  if (players.some((p) => p.handle === w.handle)) nextPlayers = players.map((p) => (p.handle === w.handle ? substitute : p));
  else {
    const at = (w.undo?.players ?? []).findIndex((p) => p.handle === w.handle);
    nextPlayers = [...players];
    nextPlayers.splice(at < 0 ? players.length : Math.min(at, players.length), 0, substitute);
  }
  const late: Withdrawal = {
    handle: w.handle,
    name: w.name,
    at: now.toISOString(),
    played: w.played,
    total: w.total,
    mode: 'replaced',
    replacedBy: substitute,
    late: true,
    fromRound,
    undo: { players, schedule, ...(w.mode === 'forfeit' ? { forfeits: w.forfeits ?? [] } : {}) },
  };
  return {
    withdrawals: [...withdrawals.slice(0, index), updated, ...withdrawals.slice(index + 1), late],
    players: nextPlayers,
    schedule: [...schedule.filter((m) => !taken.some((t) => same(t, m))), ...taken],
  };
}

// Undoing the last entry when it is a late substitute: players and calendar as they were, and the
// withdrawal it followed gets its forfeits back
export function undoLateSubstitute(withdrawals: Withdrawal[]): Withdrawal[] {
  const last = withdrawals[withdrawals.length - 1];
  const rest = withdrawals.slice(0, -1);
  if (!last?.late) return rest;
  const i = rest.map((w) => w.handle === last.handle && w.mode !== 'replaced').lastIndexOf(true);
  if (i < 0 || last.undo?.forfeits === undefined) return rest;
  return rest.map((w, j) => (j === i ? { ...w, forfeits: last.undo!.forfeits } : w));
}

// The rules say it from the season after the one it was decided in (lib/seasonClose.ts)
export const LATE_SUBSTITUTE_RULE =
  "Se per chi si ritira si trova un sostituto a stagione in corso, il sostituto gioca dal turno successivo: se chi si è ritirato aveva giocato meno di metà delle partite parte da 0 punti, altrimenti prende il suo posto in classifica con i suoi punti. I turni già passati restano come sono, e il sostituto non concorre al Trofeo Pillsbury.";

export function withLateSubstituteRule(text: string): string {
  if (text.includes(LATE_SUBSTITUTE_RULE)) return text;
  return text.trim() ? `${text.trimEnd()}\n• ${LATE_SUBSTITUTE_RULE}` : text;
}
