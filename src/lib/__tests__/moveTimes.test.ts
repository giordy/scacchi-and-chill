import { describe, expect, it } from 'vitest';
import { collectFinishedGames, estimateMoveTimes, playerMoveTimes } from '../moveTimes';
import { HistoryGame, LichessExportGame } from '../../types';

const players = ['anna', 'bruno', 'carla'].map((h) => ({ handle: h, name: h }));
const H = 3600e3;
const ten = Array.from({ length: 10 }, () => 'e4').join(' ');
const g = (round: string, white: string, black: string, s: Partial<LichessExportGame>): HistoryGame => ({
  round,
  white,
  black,
  url: '',
  lichess: { id: '', status: 'mate', winner: 'white', moves: ten, createdAt: 1000, ...s } as LichessExportGame,
});

describe('collectFinishedGames', () => {
  it('keeps the finished games played on the board between known players', () => {
    const history = [
      g('1', 'anna', 'bruno', {}),
      g('1', 'carla', 'zeta', {}), // unknown player
      g('2', 'anna', 'carla', { status: 'aborted' }),
      g('2', 'bruno', 'carla', { status: 'forfeit' }),
      g('3', 'carla', 'anna', { status: 'started' }),
    ];
    expect(collectFinishedGames(players, history, {}).map((x) => `${x.white}-${x.black}`)).toEqual(['anna-bruno']);
  });
});

describe('playerMoveTimes', () => {
  // Own times: Anna 1 h, Bruno 3 h, Carla 5 h per move; each pair meets twice (10 half-moves a game)
  const season = (extra: HistoryGame[] = [], rounds = 2) =>
    collectFinishedGames(
      players,
      [
        ...Array.from({ length: rounds }, (_, r) => [
          g(`${3 * r + 1}`, 'anna', 'bruno', { lastMoveAt: 1000 + 20 * H }), // (1 + 3) / 2 · 10
          g(`${3 * r + 2}`, 'bruno', 'carla', { lastMoveAt: 1000 + 40 * H }), // (3 + 5) / 2 · 10
          g(`${3 * r + 3}`, 'carla', 'anna', { lastMoveAt: 1000 + 30 * H }), // (5 + 1) / 2 · 10
        ]).flat(),
        ...extra,
      ],
      {}
    );
  it("tells each player's own time apart, closer to the season average while the games are few", () => {
    const few = playerMoveTimes(season());
    expect(few.get('anna')!).toBeLessThan(few.get('bruno')!);
    expect(few.get('bruno')!).toBeLessThan(few.get('carla')!);
    // The season average is 3 h: each estimate lies between it and the true time
    expect(few.get('anna')! / H).toBeGreaterThan(1);
    expect(few.get('carla')! / H).toBeLessThan(5);
    // With many games, the own games decide
    const many = playerMoveTimes(season([], 400));
    expect(many.get('anna')! / H).toBeCloseTo(1, 1);
    expect(many.get('bruno')! / H).toBeCloseTo(3, 1);
    expect(many.get('carla')! / H).toBeCloseTo(5, 1);
  });
  it('never goes below zero when a quick player meets only slow ones', () => {
    // Each game alone fits exactly with Anna at zero (or below): the average holds her up
    const history = [
      g('1', 'anna', 'bruno', { lastMoveAt: 1000 + 15 * H }),
      g('2', 'anna', 'carla', { lastMoveAt: 1000 + 20 * H }),
      g('3', 'bruno', 'carla', { lastMoveAt: 1000 + 45 * H }),
      g('4', 'carla', 'anna', { lastMoveAt: 1000 + 25 * H }),
      g('5', 'bruno', 'anna', { lastMoveAt: 1000 + 10 * H }),
      g('6', 'carla', 'bruno', { lastMoveAt: 1000 + 50 * H }),
    ];
    const t = playerMoveTimes(collectFinishedGames(players, history, {}));
    expect(t.get('anna')! / H).toBeGreaterThan(0.5);
  });
  it('adds a turn let run out to the loser', () => {
    const lost = g('7', 'anna', 'bruno', { status: 'outoftime', winner: 'white', daysPerTurn: 2, lastMoveAt: 1000 + 20 * H });
    expect(playerMoveTimes(season([lost])).get('bruno')!).toBeGreaterThan(playerMoveTimes(season()).get('bruno')!);
  });
  it('waits for three games of each player', () => {
    expect(playerMoveTimes(season([], 1)).size).toBe(0);
  });
  it('is empty when the games cannot tell the players apart', () => {
    expect(playerMoveTimes(season().slice(0, 1)).size).toBe(0);
  });
  it('stays strictly positive even when a slow outlier game dominates absolute hours', () => {
    // Mirrors a real-season failure mode: Anna and Fabio play very fast against each other,
    // while Stefano is an order of magnitude slower and had an unusually long game with Fabio.
    // Linear least squares pushed Anna below zero; the log-additive fit keeps everyone positive.
    const four = ['anna', 'fabio', 'stefano', 'luca'].map((h) => ({ handle: h, name: h }));
    const moves60 = Array.from({ length: 60 }, () => 'e4').join(' ');
    const m = (round: string, white: string, black: string, avgHours: number) =>
      g(round, white, black, { moves: moves60, lastMoveAt: 1000 + Math.round(60 * avgHours * H) });
    const history = [
      m('1', 'anna', 'fabio', 0.5),
      m('2', 'anna', 'stefano', 2.0),
      m('3', 'anna', 'luca', 1.6),
      m('4', 'fabio', 'stefano', 7.4),
      m('5', 'fabio', 'luca', 2.1),
      m('6', 'luca', 'stefano', 5.5),
    ];
    const t = playerMoveTimes(collectFinishedGames(four, history, {}));
    expect(t.size).toBe(4);
    for (const ms of t.values()) {
      expect(Number.isFinite(ms)).toBe(true);
      expect(ms).toBeGreaterThan(0);
    }
    expect(t.get('anna')!).toBeLessThan(t.get('luca')!);
    expect(t.get('luca')!).toBeLessThan(t.get('stefano')!);
  });
  it('ignores zero-duration games without producing NaN or Infinity', () => {
    const zero = g('7', 'anna', 'bruno', { lastMoveAt: 1000 }); // lastMoveAt === createdAt
    const t = playerMoveTimes(season([zero]));
    expect(t.size).toBe(3);
    for (const ms of t.values()) {
      expect(Number.isFinite(ms)).toBe(true);
      expect(ms).toBeGreaterThan(0);
    }
    expect(
      estimateMoveTimes([
        { white: 'anna', black: 'bruno', plies: 10, ms: 0 },
        { white: 'bruno', black: 'carla', plies: 10, ms: 20 * H },
        { white: 'carla', black: 'anna', plies: 10, ms: 30 * H },
      ])
    ).toBeNull();
  });
  it('is scale-invariant across game durations', () => {
    const base = [
      { white: 'anna', black: 'bruno', plies: 40, ms: 40 * H },
      { white: 'bruno', black: 'carla', plies: 60, ms: 180 * H },
      { white: 'carla', black: 'anna', plies: 50, ms: 100 * H },
    ];
    const scaled = base.map((x) => ({ ...x, ms: x.ms * 3 }));
    const a = estimateMoveTimes(base)!;
    const b = estimateMoveTimes(scaled)!;
    for (const [h, ms] of a) {
      expect(b.get(h)! / ms).toBeCloseTo(3, 5);
    }
  });
});
