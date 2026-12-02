import { describe, expect, it } from 'vitest';
import { dayStart, decodeMoves, EngineMatchGame, filterGames, gamesOf, parseIndex, parseSeasonGames, playerRows, pooled, resultFor, summarize, wilson } from '../engineMatch';
// @ts-expect-error a Node script without types
import { bandOf, encodeMoves, FROM_MOVE, isAnalysable, markNonObvious, movesOf, namesOf, tournamentGames } from '../../../scripts/fair-play.mjs';

// A move record as scripts/fair-play.mjs makes it, in play and not forced unless said
const rec = (ply: number, o: Record<string, unknown> = {}) => ({
  ply,
  moveNumber: Math.floor((ply - 1) / 2) + 1,
  san: 'e4',
  best: 'd4',
  analysed: true,
  top1: false,
  top3: true,
  inPlay: true,
  forced: false,
  choice: false,
  cpLoss: 10,
  loss: 1,
  ...o,
});

// A game where each side plays `plies` moves, built from records
function game(id: string, white: string, black: string, records: ReturnType<typeof rec>[], o: Partial<EngineMatchGame> = {}): EngineMatchGame {
  return { id, season: 'S2', at: 1000, status: 'mate', winner: 'white', white, black, finished: true, m: encodeMoves(records), ...o };
}

describe('encodeMoves and decodeMoves', () => {
  it('give back the same moves', () => {
    const records = [
      rec(1, { san: 'e4', best: 'e4', top1: true, choice: true, cpLoss: 0, loss: 0 }),
      rec(2, { san: 'e5', best: 'c5', top1: false, top3: false, inPlay: false, cpLoss: 35.6, loss: 4.4 }),
      rec(3, { san: 'Qh5', forced: true }),
      { ply: 4, moveNumber: 2, san: 'Nc6' }, // no engine line
      rec(5, { san: 'exd8=Q+', best: 'exd8=Q+', top1: true, nonObvious: true }),
    ];
    const back = decodeMoves(encodeMoves(records));
    expect(back.map((m) => m.san)).toEqual(['e4', 'e5', 'Qh5', 'Nc6', 'exd8=Q+']);
    expect(back[0]).toMatchObject({ ply: 1, color: 'white', moveNumber: 1, best: 'e4', analysed: true, top1: true, top3: true, inPlay: true, choice: true, cpLoss: 0 });
    expect(back[1]).toMatchObject({ color: 'black', best: 'c5', top1: false, top3: false, inPlay: false, cpLoss: 36, loss: 4 });
    expect(back[2].forced).toBe(true);
    expect(back[3]).toMatchObject({ analysed: false, best: undefined, top1: false });
    expect(back[4]).toMatchObject({ ply: 5, moveNumber: 3, best: 'exd8=Q+', top1: true, nonObvious: true });
    expect(back[0].nonObvious).toBe(false);
  });

  it('read nothing from an empty game', () => {
    expect(decodeMoves('')).toEqual([]);
  });
});

describe('movesOf', () => {
  // Positions searched: before each move and after the last one; scores from the side to move
  const line = (uci: string, cp: number) => ({ uci, score: { cp } });
  it('says whether each move was the engine first choice, a real choice, and what it lost', () => {
    const positions = [
      { lines: [line('e2e4', 30), line('d2d4', 28), line('c2c4', 20)], legal: 20 }, // a real choice
      { lines: [line('c7c5', -30), line('e7e5', -200)], legal: 20 }, // one good move only
      { lines: [line('g1f3', 300)], legal: 30 },
    ];
    const [w, b] = movesOf(['e4', 'e5'], positions);
    expect(w).toMatchObject({ san: 'e4', best: 'e4', top1: true, top3: true, choice: true, inPlay: true, forced: false, cpLoss: 0 });
    expect(b).toMatchObject({ san: 'e5', best: 'c5', top1: false, top3: true, choice: false, inPlay: true });
    // After e5 White is +300: Black lost 270 centipawns
    expect(b.cpLoss).toBe(270);
    expect(b.loss).toBeGreaterThan(20);
  });

  it('counts a mate as the best possible outcome, and leaves out positions without lines', () => {
    const moves = ['f3', 'e5', 'g4', 'Qh4#'];
    const positions = [
      { lines: [line('e2e4', 20)], legal: 20 },
      { lines: [], legal: 20 },
      { lines: [line('e2e4', -100)], legal: 20 },
      { lines: [line('d8h4', 2000)], legal: 30 },
      { end: 'mate' },
    ];
    const recs = movesOf(moves, positions);
    expect(recs[1].analysed).toBeUndefined();
    expect(recs[3]).toMatchObject({ san: 'Qh4#', top1: true, cpLoss: 0, loss: 0 });
  });
});

describe('bandOf', () => {
  it('measures how often a quicker search finds the reference move, in the positions that count', () => {
    const late = (ply: number, o: Record<string, unknown>) => ({ ...rec(ply), moveNumber: FROM_MOVE + ply, ...o });
    const records = [
      late(1, { bestUci: 'e2e4', choice: true }),
      late(2, { bestUci: 'e7e5' }),
      late(3, { bestUci: 'g1f3', choice: true }),
      late(4, { bestUci: 'b8c6', inPlay: false }), // does not count
      { ...rec(5), moveNumber: 1, bestUci: 'd2d4' }, // opening: does not count
    ];
    const alt = { 50000: { 1: 'e2e4', 2: 'd7d5', 3: 'g1f3', 4: 'b8c6', 5: 'd2d4' }, 300000: { 1: 'e2e4', 2: 'e7e5', 3: 'g1f3' } };
    expect(bandOf([{ records, alt }])).toEqual([
      { nodes: 50000, match: 67, choice: 100 },
      { nodes: 300000, match: 100, choice: 100 },
    ]);
  });
});

describe('isAnalysable', () => {
  const moves = 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7';
  it('takes finished standard games of at least 10 plies, never one still open', () => {
    expect(isAnalysable({ variant: 'standard', status: 'mate', moves })).toBe(true);
    expect(isAnalysable({ variant: 'standard', status: 'started', moves })).toBe(false);
    expect(isAnalysable({ variant: 'standard', status: 'created', moves })).toBe(false);
    expect(isAnalysable({ variant: 'standard', status: 'aborted', moves })).toBe(false);
    expect(isAnalysable({ variant: 'chess960', status: 'mate', moves })).toBe(false);
    expect(isAnalysable({ variant: 'standard', status: 'resign', moves: 'e4 e5' })).toBe(false);
  });
});

describe('markNonObvious', () => {
  it('marks the moves that count where the quick search preferred another move', () => {
    const late = (ply: number, o: Record<string, unknown>) => ({ ...rec(ply), moveNumber: FROM_MOVE + ply, ...o });
    const records = markNonObvious(
      [
        late(1, { bestUci: 'e2e4' }), // quick search agrees: obvious
        late(2, { bestUci: 'e7e5' }), // quick search prefers d7d5: not obvious
        late(3, { bestUci: 'g1f3', inPlay: false }), // does not count
        late(4, { bestUci: 'b8c6' }), // no quick search
      ],
      { 50000: { 1: 'e2e4', 2: 'd7d5', 3: 'f1c4' } }
    );
    expect(records.map((r: { nonObvious?: boolean }) => r.nonObvious)).toEqual([false, true, undefined, undefined]);
  });
});

describe('tournamentGames and namesOf', () => {
  const data = {
    tournament: { season: 'Stagione 2', players: [{ handle: 'Anna', name: 'Anna' }] },
    games: [
      { url: 'https://lichess.org/abcdEFGH', round: '1' },
      { url: 'https://lichess.org/decided1', decision: { result: '1-0' } },
    ],
    seasons: [
      {
        docId: 'stagione-1',
        season: 'Stagione 1',
        games: [{ id: 'old00001' }, { id: 'old00002', decision: { result: '0-0' } }],
        standings: [{ handle: 'bruno', name: 'Bruno' }],
        departures: [{ handle: 'carla', name: 'Carla', replacedBy: { handle: 'dario', name: 'Dario' } }],
      },
    ],
  };

  it('lists every game with its season, without those decided by the organizer', () => {
    expect(tournamentGames(data)).toEqual([
      { id: 'old00001', key: 'stagione-1', label: 'Stagione 1' },
      { id: 'abcdEFGH', key: 'current', label: 'Stagione 2' },
    ]);
  });

  it('names every player of every season, substitutes included', () => {
    expect(namesOf(data)).toEqual({ anna: 'Anna', bruno: 'Bruno', carla: 'Carla', dario: 'Dario' });
  });
});

describe('summarize', () => {
  it('counts only positions in play and not forced, from the given move on, and the opening apart', () => {
    const moves = decodeMoves(
      encodeMoves([
        { ...rec(1), moveNumber: 3, top1: true },
        { ...rec(2), moveNumber: 12, top1: true, choice: true, nonObvious: true, cpLoss: 0, loss: 0 },
        { ...rec(3), moveNumber: 13, top1: false, choice: true, nonObvious: true, cpLoss: 40, loss: 12 },
        { ...rec(4), moveNumber: 14, top1: true, inPlay: false },
        { ...rec(5), moveNumber: 15, top1: true, forced: true },
      ])
    ).map((m, i) => ({ ...m, moveNumber: [3, 12, 13, 14, 15][i] }));
    expect(summarize(moves, 11)).toEqual({ positions: 2, top1: 1, choices: 2, choiceTop1: 1, nonObvious: 2, nonObviousTop1: 1, cpLoss: 20, mistakes: 1, opening: 1, openingTop1: 1 });
  });

  it('gives no average without positions', () => {
    expect(summarize([], 11).cpLoss).toBeNaN();
  });
});

describe('wilson', () => {
  it('gives the 95% interval of a proportion, in percent', () => {
    const [lo, hi] = wilson(21, 26);
    expect(Math.round(lo)).toBe(62);
    expect(Math.round(hi)).toBe(91);
    expect(wilson(0, 0).every(Number.isNaN)).toBe(true);
    expect(wilson(3, 3)[1]).toBe(100);
  });
});

describe('players and games', () => {
  // Ten moves each of opening (never the engine's move), then n plies from move 11 on: the move
  // number comes from the place in the game, as the Action saves it
  const opening = Array.from({ length: 20 }, (_, i) => rec(i + 1));
  const late = (n: number, o: (i: number) => Record<string, unknown>) => [
    ...opening,
    ...Array.from({ length: n }, (_, i) => ({ ...rec(21 + i), ...o(i) })),
  ];
  // White matches every move, Black one in four; all real choices
  const sharp = late(40, (i) => ({ top1: i % 2 === 0 || i % 8 === 1, choice: true }));
  const games = [
    game('g1', 'anna', 'bruno', sharp, { at: 2000 }),
    game('g2', 'bruno', 'carla', late(4, () => ({ top1: true })), { at: 3000, finished: false, status: 'started', winner: undefined }),
    game('g3', 'carla', 'anna', late(40, () => ({ top1: false })), { at: 1000, season: 'S1', winner: undefined, status: 'draw' }),
  ];

  it('sorts players by the real choices, those with few positions last', () => {
    const rows = playerRows(games, 11);
    expect(rows.map((r) => r.player)).toEqual(['anna', 'bruno', 'carla']);
    expect(rows[0]).toMatchObject({ games: 2, summary: { positions: 40, top1: 20, choices: 20, choiceTop1: 20 } });
    // carla has 22 positions but none a real choice; bruno's 22 with 7 matches come first
    expect(rows[1].summary).toMatchObject({ positions: 22, top1: 7 });
  });

  it('pools every player into one reference', () => {
    const all = pooled(playerRows(games, 11));
    expect(all).toMatchObject({ positions: 84, top1: 29, choices: 40, choiceTop1: 25, opening: 60, openingTop1: 0 });
    expect(all.cpLoss).toBe(10);
  });

  it('filters by season and date, and never shows a game still open', () => {
    expect(filterGames(games, {}).map((g) => g.id)).toEqual(['g1', 'g3']);
    expect(filterGames(games, { season: 'S2' }).map((g) => g.id)).toEqual(['g1']);
    expect(filterGames(games, { since: 2000 }).map((g) => g.id)).toEqual(['g1']);
  });

  it("lists a player's games in order, with the result for their side", () => {
    const mine = gamesOf('anna', games, 11);
    expect(mine.map((g) => [g.game.id, g.color, g.opponent, resultFor(g.game, g.color)])).toEqual([
      ['g3', 'black', 'carla', 'patta'],
      ['g1', 'white', 'bruno', 'vinta'],
    ]);
    expect(resultFor(games[1], 'white')).toBe('in corso');
    expect(resultFor(games[0], 'black')).toBe('persa');
  });
});

describe('parseSeasonGames', () => {
  it('reads the saved JSON and leaves out what is not a game', () => {
    const ok = game('g1', 'a', 'b', [rec(1)]);
    expect(parseSeasonGames(JSON.stringify([ok, { id: 'x' }, null]))).toEqual([ok]);
    expect(parseSeasonGames('not json')).toEqual([]);
    expect(parseSeasonGames(undefined)).toEqual([]);
  });
});

describe('edge cases', () => {
  const opening = Array.from({ length: 20 }, (_, i) => rec(i + 1));
  const lateMoves = (n: number, o: (i: number) => Record<string, unknown>) => [...opening, ...Array.from({ length: n }, (_, i) => ({ ...rec(21 + i), ...o(i) }))];

  it('sorts a 0% of real choices above no real choice at all, then by name', () => {
    const games = [
      // anna (White): 20 positions, real choices all missed; bruno (Black): 20 positions, no real choice
      game('g1', 'anna', 'bruno', lateMoves(40, (i) => ({ top1: false, choice: i % 2 === 0 }))),
      // carla and dario: the same, so they tie and go by name
      game('g2', 'dario', 'carla', lateMoves(40, () => ({ top1: false }))),
    ];
    expect(playerRows(games, 11).map((r) => r.player)).toEqual(['anna', 'bruno', 'carla', 'dario']);
  });

  it('calls a finished game without a winner a draw, whatever the status', () => {
    const g = game('g1', 'a', 'b', [rec(1)], { winner: undefined, status: 'outoftime' });
    expect(resultFor(g, 'white')).toBe('patta');
    expect(resultFor({ ...g, status: 'timeout' }, 'black')).toBe('patta');
  });

  it('reads a day from a date field in local time', () => {
    expect(dayStart('2026-09-01')).toBe(new Date(2026, 8, 1).getTime());
    expect(dayStart('')).toBeUndefined();
    expect(dayStart('1/9/2026')).toBeUndefined();
    // A game created just after local midnight counts from that day
    const g = game('g1', 'a', 'b', [rec(1)], { at: new Date(2026, 8, 1, 0, 30).getTime() });
    expect(filterGames([g], { since: dayStart('2026-09-01') })).toHaveLength(1);
    expect(filterGames([g], { since: dayStart('2026-09-02') })).toHaveLength(0);
  });
});

describe('parseIndex', () => {
  it('reads a saved index, with defaults for what is missing', () => {
    const index = parseIndex({
      at: '2026-12-02T10:00:00Z',
      seasons: [
        { key: 'current', label: 'Stagione 2', doc: 'fairPlay-current' },
        { key: 'stagione-1', doc: 'fairPlay-stagione-1' }, // no label: the key
        { key: 'àccent', label: 'Old', doc: 'fairPlay-àccent' }, // any id Firestore takes
        { key: 'x', doc: 'other/fairPlay-x' }, // not one of ours
        { doc: 'fairPlay-y' }, // no key
      ],
      names: { anna: 'Anna', bruno: 3 },
      band: [{ nodes: 50000, match: 77, choice: 65 }, { nodes: 1, match: 'x' }],
    });
    expect(index).toEqual({
      at: '2026-12-02T10:00:00Z',
      engine: 'Stockfish',
      nodes: 0,
      fromMove: 11,
      names: { anna: 'Anna' },
      band: [{ nodes: 50000, match: 77, choice: 65 }],
      seasons: [
        { key: 'current', label: 'Stagione 2', doc: 'fairPlay-current' },
        { key: 'stagione-1', label: 'stagione-1', doc: 'fairPlay-stagione-1' },
        { key: 'àccent', label: 'Old', doc: 'fairPlay-àccent' },
      ],
    });
  });

  it('reads nothing from a document without an analysis', () => {
    expect(parseIndex(undefined)).toBeNull();
    expect(parseIndex({ seasons: [] })).toBeNull();
    expect(parseIndex({ at: 'x' })).toBeNull();
  });
});
