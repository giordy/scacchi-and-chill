import { describe, expect, it } from 'vitest';
import {
  addLateSubstitute,
  applyWithdrawals,
  canAddLateSubstitute,
  LATE_SUBSTITUTE_RULE,
  lateSubstituteMatches,
  lateSubstituteStart,
  planWithdrawal,
  undoLateSubstitute,
  withdrawalNote,
  withdrawPlayer,
  withLateSubstituteRule,
} from '../withdrawals';
import { DEFAULT_TOURNAMENT } from '../tournament';
import { computeStandings } from '../standings';
import { HistoryGame, LichessExportGame, Player, ScheduledMatch } from '../../types';

const players: Player[] = ['anna', 'bruno', 'carla', 'dario'].map((h) => ({ handle: h, name: h.toUpperCase() }));
// Single round robin of 4: 3 games each
const schedule: ScheduledMatch[] = [
  { round: '1', white: 'anna', black: 'bruno' },
  { round: '1', white: 'carla', black: 'dario' },
  { round: '2', white: 'bruno', black: 'carla' },
  { round: '2', white: 'dario', black: 'anna' },
  { round: '3', white: 'anna', black: 'carla' },
  { round: '3', white: 'bruno', black: 'dario' },
];
const url = (id: string) => `https://lichess.org/${id}`;
const states: Record<string, LichessExportGame> = {
  aaaaaaaa: { id: 'aaaaaaaa', status: 'resign', winner: 'black' }, // Bruno beats Anna
  bbbbbbbb: { id: 'bbbbbbbb', status: 'mate', winner: 'white' }, // Carla beats Dario
  cccccccc: { id: 'cccccccc', status: 'resign', winner: 'white' }, // Bruno beats Carla
  dddddddd: { id: 'dddddddd', status: 'started' }, // Dario – Anna, still on
};
const history: HistoryGame[] = [
  { ...schedule[0], url: url('aaaaaaaa') },
  { ...schedule[1], url: url('bbbbbbbb') },
  { ...schedule[2], url: url('cccccccc') },
  { ...schedule[3], url: url('dddddddd') },
];
const points = (h: HistoryGame[], who = players) =>
  Object.fromEntries(computeStandings(who, h, states).standings.map((s) => [s.handle, s.points]));

describe('half rule', () => {
  it('annuls everything under half', () => {
    // Anna: 1 played (lost to Bruno) of 3
    const plan = planWithdrawal('anna', history, schedule, states);
    expect(plan).toMatchObject({ played: 1, total: 3, mode: 'annulled' });
    const ch = withdrawPlayer(players[0], plan, players, schedule);
    const view = applyWithdrawals(history, [ch.withdrawal]);
    expect(points(view, ch.players)).toEqual({ bruno: 1, carla: 1, dario: 0 }); // Bruno loses the win on Anna
    expect(ch.schedule.some((m) => m.white === 'anna' || m.black === 'anna')).toBe(false);
  });

  it('keeps the results from half on and gives the games left by forfeit', () => {
    // Bruno: 2 played of 3, Bruno – Dario left
    const plan = planWithdrawal('bruno', history, schedule, states);
    expect(plan).toMatchObject({ played: 2, total: 3, mode: 'forfeit' });
    const ch = withdrawPlayer(players[1], plan, players, schedule);
    const view = applyWithdrawals(history, [ch.withdrawal]);
    expect(points(view)).toMatchObject({ bruno: 2, dario: 1 });
    expect(view.find((g) => g.round === '3' && g.white === 'bruno')?.lichess).toMatchObject({ status: 'forfeit', winner: 'black' });
    expect(withdrawalNote('bruno', [ch.withdrawal])).toBe('ritirato');
  });

  it('turns a game still on into a forfeit', () => {
    const plan = planWithdrawal('dario', history, schedule, states);
    expect(plan).toMatchObject({ played: 1, total: 3, mode: 'annulled' });
    const forfeit = withdrawPlayer(players[3], { ...plan, mode: 'forfeit' }, players, schedule);
    const view = applyWithdrawals(history, [forfeit.withdrawal]);
    expect(view.find((g) => g.round === '2' && g.white === 'dario')).toMatchObject({ url: '', lichess: { winner: 'black' } });
  });
});

describe('substitute', () => {
  it('takes the place, the points and the games left', () => {
    const plan = planWithdrawal('anna', history, schedule, states);
    const elena = { handle: 'elena', name: 'ELENA' };
    const ch = withdrawPlayer(players[0], plan, players, schedule, elena);
    expect(ch.players.map((p) => p.handle)).toEqual(['elena', 'bruno', 'carla', 'dario']);
    expect(ch.schedule.filter((m) => m.white === 'elena' || m.black === 'elena').map((m) => m.round).sort()).toEqual(['2', '3']);
    expect(ch.deleteGames.map((g) => g.url)).toEqual([url('dddddddd')]); // to be created again for Elena
    const view = applyWithdrawals(history.filter((g) => !ch.deleteGames.includes(g)), [ch.withdrawal]);
    expect(view.find((g) => g.round === '1' && g.black === 'bruno')?.white).toBe('elena');
    expect(withdrawalNote('elena', [ch.withdrawal])).toBe('subentrato a ANNA');
  });
});

describe('a substitute found later', () => {
  const zeno = { handle: 'zeno', name: 'ZENO' };

  it('under half: the games stay annulled, the substitute starts from 0 and plays from the next round', () => {
    // Anna: 1 played of 3, out; her game of round 2 (with Dario) was on, round 3 not created yet
    const out = withdrawPlayer(players[0], planWithdrawal('anna', history, schedule, states), players, schedule);
    const withdrawals = [out.withdrawal];
    // Round 1 and 2 have games on Lichess: only round 3 is left to play
    expect(lateSubstituteMatches(out.withdrawal, history).map((m) => m.round)).toEqual(['3']);
    expect(lateSubstituteStart(lateSubstituteMatches(out.withdrawal, history), history)).toBe('3');
    expect(canAddLateSubstitute(withdrawals, 0, history)).toBe(true);

    const ch = addLateSubstitute(withdrawals, 0, out.players, out.schedule, history, zeno, '3', new Date('2026-11-20'));
    expect(ch.players.map((p) => p.handle)).toEqual(['zeno', 'bruno', 'carla', 'dario']);
    expect(ch.schedule.filter((m) => m.white === 'zeno' || m.black === 'zeno')).toEqual([{ round: '3', white: 'zeno', black: 'carla' }]);
    expect(ch.withdrawals[1]).toMatchObject({ handle: 'anna', mode: 'replaced', replacedBy: zeno, late: true, fromRound: '3' });
    // Anna's games stay annulled: Zeno has no points, Bruno lost his win over Anna
    expect(points(applyWithdrawals(history, ch.withdrawals), ch.players)).toEqual({ zeno: 0, bruno: 1, carla: 1, dario: 0 });
    expect(withdrawalNote('zeno', ch.withdrawals)).toBe('subentrato a ANNA');
    // One substitute per withdrawal
    expect(canAddLateSubstitute(ch.withdrawals, 0, history)).toBe(false);
    expect(canAddLateSubstitute(ch.withdrawals, 1, history)).toBe(false);
  });

  it('from half on: the substitute takes the place and its points, the forfeits before stay', () => {
    // A fourth round for Bruno: 2 played of 4, so forfeits for rounds 3 and 4
    const longer = [...schedule, { round: '4', white: 'dario', black: 'bruno' }];
    const plan = planWithdrawal('bruno', history, longer, states);
    expect(plan).toMatchObject({ played: 2, total: 4, mode: 'forfeit' });
    const out = withdrawPlayer(players[1], plan, players, longer);
    const ch = addLateSubstitute([out.withdrawal], 0, out.players, out.schedule, history, zeno, '4', new Date('2026-11-20'));

    expect(ch.players.map((p) => p.handle)).toEqual(['anna', 'zeno', 'carla', 'dario']);
    expect(ch.withdrawals[0].forfeits).toEqual([{ round: '3', white: 'bruno', black: 'dario' }]);
    expect(ch.schedule.filter((m) => m.white === 'zeno' || m.black === 'zeno')).toEqual([{ round: '4', white: 'dario', black: 'zeno' }]);
    // Zeno has Bruno's two wins; Dario keeps the forfeit of round 3
    const view = applyWithdrawals(history, ch.withdrawals);
    expect(points(view, ch.players)).toMatchObject({ zeno: 2, dario: 1 });
    expect(view.find((g) => g.round === '3' && g.black === 'dario')).toMatchObject({ white: 'zeno', lichess: { status: 'forfeit', winner: 'black' } });

    // Undone: players, calendar and forfeits as before
    const back = undoLateSubstitute(ch.withdrawals);
    expect(back).toEqual([out.withdrawal]);
    expect(ch.withdrawals[1].undo).toMatchObject({ players: out.players, schedule: out.schedule });
  });

  it('is not offered for a replacement made with the withdrawal', () => {
    const ch = withdrawPlayer(players[0], planWithdrawal('anna', history, schedule, states), players, schedule, { handle: 'elena', name: 'ELENA' });
    expect(canAddLateSubstitute([ch.withdrawal], 0, history)).toBe(false);
  });

  it('is said in the rules, once, at the end', () => {
    const old = DEFAULT_TOURNAMENT.withdrawalText!.replace(`\n• ${LATE_SUBSTITUTE_RULE}`, '');
    expect(old).not.toContain(LATE_SUBSTITUTE_RULE);
    expect(withLateSubstituteRule(old)).toBe(DEFAULT_TOURNAMENT.withdrawalText);
    expect(withLateSubstituteRule(DEFAULT_TOURNAMENT.withdrawalText!)).toBe(DEFAULT_TOURNAMENT.withdrawalText);
    expect(withLateSubstituteRule('')).toBe('');
  });
});
