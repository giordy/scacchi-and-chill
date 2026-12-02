import { describe, expect, it } from 'vitest';
import { objectiveReached, outOfRace, projectedPoints, shownGap, trendOf, PillsburyRace, pillsburyRace, pillsburyStandings, pillsburyWinners, pillsburyWins, reigningPillsbury } from '../pillsbury';
import { computeElo, currentSeason } from '../tournamentElo';
import { parsePublicView, publicViewHref, tabOfView } from '../routes';
import { SeasonArchive } from '../../types';

const players = ['anna', 'bruno', 'carla', 'dario', 'elena'].map((h) => ({ handle: h, name: h }));
const g = (white: string, black: string, result: '1-0' | '0-1' | '½-½', end: number) => ({ white, black, result, end, round: String(end) });

describe('the race for the Trofeo Pillsbury', () => {
  // Last season Anna beat Bruno and Carla: this season Carla beats Anna, Bruno loses to Carla
  const report = computeElo([
    { key: 's1', players: ['anna', 'bruno', 'carla', 'elena'], games: [g('anna', 'bruno', '1-0', 1), g('anna', 'carla', '1-0', 2)] },
    { key: 'current', players: ['anna', 'bruno', 'carla', 'dario', 'elena'], games: [] },
  ]);
  const history = [
    { round: '1', white: 'carla', black: 'anna', url: 'https://lichess.org/aaaaaaaa' },
    { round: '1', white: 'bruno', black: 'carla', url: 'https://lichess.org/bbbbbbbb' },
    { round: '1', white: 'dario', black: 'anna', url: 'https://lichess.org/cccccccc' },
  ];
  const states = {
    aaaaaaaa: { id: 'aaaaaaaa', status: 'resign', winner: 'white' as const, lastMoveAt: 10 },
    bbbbbbbb: { id: 'bbbbbbbb', status: 'resign', winner: 'black' as const, lastMoveAt: 11 },
    cccccccc: { id: 'cccccccc', status: 'resign', winner: 'white' as const, lastMoveAt: 12 },
  };
  const race = pillsburyRace(players, report, history, history, states);

  it('orders who played by the points beyond the pronostico, with an arrow each', () => {
    // Dario, an esordiente, beat Anna: his objective is hers, the strongest player's
    expect(race.rows.map((r) => r.handle)).toEqual(['carla', 'dario', 'bruno', 'anna']);
    expect(race.rows[0].trend).toBe('up');
    expect(race.rows.map((r) => r.trend)).toContain('down');
  });

  it('keeps apart who has not played a game that counts', () => {
    expect(race.waiting).toEqual(['elena']);
    // The games that count, played of all: Carla played Anna and Bruno; Anna's game against Dario,
    // an esordiente, counts for him alone
    expect(race.counted.carla).toEqual({ played: 2, games: 2 });
    expect(race.counted.elena).toEqual({ played: 0, games: 0 });
    expect(race.counted.anna).toEqual({ played: 1, games: 1 });
    expect(race.counted.dario).toEqual({ played: 1, games: 1 });
  });

  it("has the esordienti in the race, with the strongest player's objective", () => {
    expect(race.newcomers).toEqual(['dario']);
    expect(race.forecasts.dario.newcomer).toBe(true);
    expect(race.forecasts.dario.expected).toBeCloseTo(0.5, 9); // against Anna, the strongest
  });

  it('does not count the esordienti for the players the trophy needs', () => {
    // Anna, Bruno, Carla and Elena are four, Dario apart: without Elena the trophy is suspended
    expect(race.suspended).toBe(false);
    const three = pillsburyRace(players.filter((p) => p.handle !== 'elena'), report, history, history, states);
    expect(three.suspended).toBe(true);
    expect(three.rows.map((r) => r.handle)).toContain('dario');
  });
});

describe('an esordiente in the race for the trophy', () => {
  const report = computeElo([
    { key: 's1', players: ['anna', 'bruno', 'carla', 'elena'], games: [g('anna', 'bruno', '1-0', 1), g('anna', 'carla', '1-0', 2), g('anna', 'elena', '1-0', 3), g('bruno', 'carla', '½-½', 4)] },
    { key: 'current', players: ['anna', 'bruno', 'carla', 'dario', 'elena'], games: [] },
  ]);
  const pairs: [string, string][] = [
    ['dario', 'anna'], ['bruno', 'dario'], ['dario', 'carla'], ['elena', 'dario'],
    ['anna', 'bruno'], ['carla', 'anna'], ['anna', 'elena'], ['bruno', 'carla'], ['elena', 'bruno'], ['carla', 'elena'],
  ];
  const history = pairs.map(([white, black], i) => ({ round: String(i + 1), white, black, url: `https://lichess.org/game000${i}` }));
  // Each game as the Elo expects, near enough: the strongest wins, the others draw. Dario's results vary
  const race = (dario: ('1-0' | '0-1' | '½-½')[]) => {
    const results = [...dario, '1-0', '0-1', '1-0', '½-½', '½-½', '½-½'];
    const states = Object.fromEntries(
      history.map((h, i) => {
        const r = results[i];
        const winner = r === '1-0' ? ('white' as const) : r === '0-1' ? ('black' as const) : undefined;
        const id = `game000${i}`;
        return [id, { id, status: winner ? 'resign' : 'draw', winner, lastMoveAt: 10 + i }];
      })
    );
    return pillsburyRace(players, report, history, history, states);
  };

  it('wins it by doing better than the strongest player would', () => {
    // Dario beats everyone, Anna the strongest included
    const r = race(['1-0', '0-1', '1-0', '0-1']);
    expect(r.rows[0].handle).toBe('dario');
    expect(pillsburyWinners(r).map((w) => w.handle)).toEqual(['dario']);
  });

  it('is out of the race once out of the season: withdrawn, or out for fair play', () => {
    const withdrawn = pillsburyRace(players, report, history, history, {}, [{ handle: 'dario', name: 'dario', mode: 'forfeit', played: 2, total: 4, at: '2026-11-01' }] as never);
    expect(withdrawn.forecasts.dario).toBeUndefined();
    expect(withdrawn.newcomers).not.toContain('dario');
    // Lichess closed Dario's game against Anna for cheating, Anna the winner: Dario at fault
    const cheat = { game0000: { id: 'game0000', status: 'cheat', winner: 'black' as const, lastMoveAt: 10 } };
    expect(outOfRace(history, cheat, undefined, true)).toEqual(new Set(['dario']));
    const banned = pillsburyRace(players, report, history, history, cheat, undefined, true);
    expect(banned.forecasts.dario).toBeUndefined();
    expect(banned.newcomers).not.toContain('dario');
    // Before the rule applies he stays in, his game decided at the table not counted
    expect(pillsburyRace(players, report, history, history, cheat).forecasts.dario).toMatchObject({ played: 0, newcomer: true });
  });

  it('reads the handles without case', () => {
    const named = players.map((p) => (p.handle === 'dario' ? { handle: 'Dario', name: 'Dario' } : p));
    const r = race(['1-0', '0-1', '1-0', '0-1']);
    const states = Object.fromEntries(history.map((h, i) => [`game000${i}`, { id: `game000${i}`, status: 'resign', winner: (['white', 'black', 'white', 'black', 'white', 'black', 'white'] as const)[i] ?? 'white', lastMoveAt: 10 + i }]));
    const upper = pillsburyRace(named, report, history, history, states as never);
    expect(upper.newcomers).toEqual(['Dario']);
    expect(upper.forecasts.Dario.newcomer).toBe(true);
    expect(upper.suspended).toBe(false);
    expect(r.newcomers).toEqual(['dario']);
  });

  it('keeps the esordienti out of the count for the minimum, even when they lead', () => {
    // Elena does not play: Anna, Bruno and Carla are three, Dario apart
    const three = players.filter((p) => p.handle !== 'elena');
    const states = Object.fromEntries(history.slice(0, 3).map((h, i) => [`game000${i}`, { id: `game000${i}`, status: 'resign', winner: i === 1 ? 'black' : 'white', lastMoveAt: 10 + i }]));
    const r = pillsburyRace(three, report, history.slice(0, 3), history.slice(0, 3), states as never);
    expect(r.rows[0].handle).toBe('dario');
    expect(r.suspended).toBe(true);
    expect(pillsburyWinners(r)).toEqual([]);
  });

  it('marks the esordienti in the race kept by the archive', () => {
    const final = pillsburyStandings(race(['1-0', '0-1', '1-0', '0-1']))!;
    expect(final.find((e) => e.handle === 'dario')).toMatchObject({ newcomer: true, winner: true, place: 1 });
    expect(final.filter((e) => e.newcomer).map((e) => e.handle)).toEqual(['dario']);
  });

  it('is below it doing as well as an average player', () => {
    // Loses to Anna, draws with the others: what Bruno or Carla would do
    const r = race(['0-1', '½-½', '½-½', '½-½']);
    expect(r.rows.find((x) => x.handle === 'dario')!.trend).toBe('down');
    expect(pillsburyWinners(r).map((w) => w.handle)).not.toContain('dario');
  });
});

describe('the race, with who left and the games won at the table', () => {
  const report = computeElo([
    { key: 's1', players: ['anna', 'bruno', 'carla', 'elena'], games: [g('anna', 'bruno', '1-0', 1), g('carla', 'elena', '1-0', 2)] },
    { key: 'current', players: ['anna', 'bruno', 'carla', 'elena'], games: [] },
  ]);
  const four = players.filter((p) => p.handle !== 'dario');
  // Bruno beat Anna, then left: his game against Carla is a forfeit (a win for Carla at the table)
  const history = [
    { round: '1', white: 'bruno', black: 'anna', url: 'https://lichess.org/aaaaaaaa' },
    { round: '2', white: 'carla', black: 'bruno', url: '', lichess: { id: '', status: 'forfeit', winner: 'white' as const } },
    { round: '2', white: 'anna', black: 'elena', url: 'https://lichess.org/bbbbbbbb' },
  ];
  const states = {
    aaaaaaaa: { id: 'aaaaaaaa', status: 'resign', winner: 'white' as const, lastMoveAt: 10 },
    bbbbbbbb: { id: 'bbbbbbbb', status: 'aborted' },
  };
  const withdrawals = [{ handle: 'bruno', name: 'bruno', mode: 'forfeit' as const, played: 1, total: 3, at: '2026-11-01' }];
  const race = pillsburyRace(four, report, history, history, states as never, withdrawals as never);

  it('leaves out who left the season, though their name stays in the list (forfeits)', () => {
    expect([...race.rows, ...race.waiting.map((handle) => ({ handle }))].map((r) => r.handle)).not.toContain('bruno');
    expect(race.forecasts.bruno).toBeUndefined();
    // Without the withdrawal Bruno would lead the race with his win
    expect(pillsburyRace(four, report, history, history, states as never).rows[0].handle).toBe('bruno');
  });

  it('leaves out a substitute who came late, though the place stays in the standings', () => {
    // Elena came in for Bruno later on: she plays from a later round, out of the race
    const late = [...withdrawals, { handle: 'bruno', name: 'bruno', mode: 'replaced' as const, replacedBy: { handle: 'dario', name: 'dario' }, late: true as const, fromRound: '3', played: 1, total: 3, at: '2026-11-20' }];
    const withDario = [...four.filter((p) => p.handle !== 'bruno'), players.find((p) => p.handle === 'dario')!];
    const race = pillsburyRace(withDario, report, history, history, states as never, late as never);
    expect([...race.rows, ...race.waiting.map((handle) => ({ handle }))].map((r) => r.handle)).not.toContain('dario');
    expect(race.newcomers).not.toContain('dario');
  });

  it('leaves out, once the rule applies, who had a game closed for cheating', () => {
    const cheat = { ...states, aaaaaaaa: { ...states.aaaaaaaa, status: 'cheat' } };
    // Bruno won his game against Anna, then Lichess closed it for cheating: Anna is at fault
    const before = pillsburyRace(four, report, history, history, cheat as never);
    expect(before.forecasts.anna).toBeDefined();
    const after = pillsburyRace(four, report, history, history, cheat as never, undefined, true);
    expect(after.forecasts.anna).toBeUndefined();
    expect([...after.rows, ...after.waiting.map((handle) => ({ handle }))].map((r) => r.handle)).not.toContain('anna');
    expect(after.newcomers).not.toContain('anna');
  });

  it('makes no objective of a forfeit or an aborted game', () => {
    // Carla's only game is a forfeit, Anna's second was aborted: no game that counts for either
    expect(race.counted.carla).toEqual({ played: 0, games: 0 });
    expect(race.counted.anna).toEqual({ played: 1, games: 1 }); // the game lost to Bruno, played
  });
});

describe('the reigning Trofeo Pillsbury', () => {
  const season = (id: string, archivedAt: string, winner?: string): SeasonArchive => ({
    id, season: id, title: 'T', archivedAt, standings: [], gamesPlayed: 0,
    awards: winner ? [{ id: 'pillsbury', emoji: '🌱', title: 'Trofeo Pillsbury', description: '', winners: [{ handle: winner, name: winner }], detail: '' }] : [],
  });
  const seasons = [season('s1', '2026-01-01'), season('s2', '2027-01-01', 'Carla'), season('s3', '2028-01-01', 'bruno'), season('s4', '2029-01-01')];

  it('is the winner of the latest season that gave it', () => {
    expect(reigningPillsbury(seasons)).toEqual({ season: 's3', handles: ['bruno'] });
    expect(reigningPillsbury([seasons[0]])).toBeUndefined();
    expect(pillsburyWins('carla', seasons)).toEqual(['s2']);
  });
});

describe('the Pillsbury view', () => {
  it('has its own address, under the standings tab', () => {
    expect(publicViewHref('pillsbury')).toBe('#/pillsbury');
    expect(parsePublicView('#/pillsbury')).toBe('pillsbury');
    expect(tabOfView('pillsbury')).toBe('standings');
  });
});

describe('projectedPoints', () => {
  it('adds to the points made those expected from the games still to play', () => {
    expect(projectedPoints({ expected: 8.2, games: 14, expectedSoFar: 1.2, points: 2, played: 2, spread: 1 })).toBe(9);
  });
});

describe('objectiveReached', () => {
  const f = (expected: number, points: number) => ({ expected, games: 6, expectedSoFar: 0, points, played: 3, spread: 1 });
  it('compares the points with the objective as shown, to the half point', () => {
    expect(objectiveReached(f(2.3, 2.5))).toBe(true); // objective 2½
    expect(objectiveReached(f(2.3, 2))).toBe(false);
    expect(objectiveReached(f(1.1, 1))).toBe(true); // objective 1
  });
  it('never counts an objective of zero as reached', () => {
    expect(objectiveReached(f(0.2, 0))).toBe(false);
  });
});

describe('the race weighs each gap by how sure the objective is', () => {
  // Bruno and the newcomer Dario start from the same rating and both beat Anna: the same points
  // beyond the objective, but Dario's objective comes from a Lichess seed, far less sure
  const s1 = { key: 's1', players: ['anna', 'bruno', 'carla', 'elena'], games: [g('anna', 'bruno', '1-0', 1), g('carla', 'elena', '1-0', 2), g('bruno', 'carla', '½-½', 3)] };
  const bruno = currentSeason(computeElo([s1, { key: 'current', players: ['anna', 'bruno', 'carla', 'elena'], games: [] }])).start.get('bruno')!;
  const report = computeElo([s1, { key: 'current', players: ['anna', 'bruno', 'carla', 'dario', 'elena'], seeds: { dario: bruno }, seedSigmas: { dario: 300 }, games: [] }]);
  const history = [
    { round: '1', white: 'dario', black: 'anna', url: 'https://lichess.org/aaaaaaaa' },
    { round: '2', white: 'bruno', black: 'anna', url: 'https://lichess.org/bbbbbbbb' },
  ];
  const states = {
    aaaaaaaa: { id: 'aaaaaaaa', status: 'resign', winner: 'white' as const, lastMoveAt: 10 },
    bbbbbbbb: { id: 'bbbbbbbb', status: 'resign', winner: 'white' as const, lastMoveAt: 11 },
  };
  const race = pillsburyRace(players, report, history, history, states);

  it('puts first, of two equal gaps, the one from the surer objective', () => {
    const [first, second] = race.rows;
    expect([first.handle, second.handle]).toEqual(['bruno', 'dario']);
    expect(first.over).toBeCloseTo(second.over, 9);
    expect(second.forecast.spread).toBeGreaterThan(first.forecast.spread);
    expect(first.score).toBeCloseTo(first.over / first.forecast.spread, 9);
  });

  it('gives the trophy to the first of those above the objective, not to one in line ahead of them', () => {
    const row = (handle: string, over: number, score: number) => ({ handle, over, gap: Math.round(over * 2) / 2, score, trend: (over >= 0.5 ? 'up' : 'same') as 'up' | 'same', forecast: race.rows[0].forecast });
    const r = (rows: ReturnType<typeof row>[]): PillsburyRace => ({ suspended: false, rows, waiting: [], counted: {}, forecasts: {}, newcomers: [] });
    expect(pillsburyWinners(r([row('carla', 0.4, 0.4), row('anna', 1, 0.3), row('bruno', 2, 0.3)])).map((x) => x.handle)).toEqual(['anna', 'bruno']);
    expect(pillsburyWinners(r([row('carla', 0.4, 0.4)]))).toEqual([]);
  });

  it('reads the arrow from the numbers shown, so that it never contradicts them', () => {
    const f = (expected: number, expectedSoFar: number, points: number) => ({ expected, games: 14, expectedSoFar, points, played: 2, spread: 1 });
    // Objective 6.8 shown as 7, ritmo 6.6 shown as 6½: below, though only by 0.2
    expect(trendOf(f(6.8, 1.2, 1))).toBe('down');
    expect(shownGap(f(6.8, 1.2, 1))).toBe(-0.5);
    // Shown equal: in line
    expect(trendOf(f(2, 1, 1))).toBe('same');
    // At the end the ritmo is the points: 7½ against an objective of 7.2 shown as 7 is above
    expect(trendOf(f(7.2, 7.2, 7.5))).toBe('up');
    expect(trendOf(f(7.3, 7.3, 7.5))).toBe('same'); // 7.3 is shown as 7½
  });
});
