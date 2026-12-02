import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
// @ts-expect-error a Node script without types
import { bandOf, isAnalysable, legalMoves, quickSearches, searchGame, tournamentGames } from '../../../scripts/fair-play.mjs';

// An engine that answers like Stockfish: the first legal moves of the position as its lines, the
// first scored +0.10 for the side to move; it counts the searches and their depth
function fakeEngine(name = 'Stockfish 19') {
  let fen = '';
  const searches: { fen: string; nodes: string }[] = [];
  return {
    name,
    searches,
    send(cmd: string) {
      if (cmd.startsWith('position fen ')) fen = cmd.slice(13);
    },
    async ask(cmd: string) {
      if (!cmd.startsWith('go ')) return [];
      searches.push({ fen, nodes: cmd.split(' ')[2] });
      const moves = new Chess(fen).moves({ verbose: true }).map((m) => m.from + m.to + (m.promotion ?? ''));
      if (moves.length === 0) return ['bestmove (none)'];
      return [
        ...moves.slice(0, 3).map((m, i) => `info depth 12 seldepth 15 multipv ${i + 1} score cp ${10 - i * 30} nodes 1000 nps 1 pv ${m}`),
        `bestmove ${moves[0]}`,
      ];
    },
  };
}

const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fair-play-'));
  dirs.push(d);
  return d;
};
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const MOVES = 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7';

describe('searchGame', () => {
  it('searches every position once, and only the new ones on the next run', async () => {
    const dir = tmp();
    const e = fakeEngine();
    await searchGame(e, { id: 'g1', moves: MOVES }, dir, 1000);
    expect(e.searches).toHaveLength(11); // 10 moves: 11 positions
    // Again: everything from the cache
    const again = fakeEngine();
    const { positions } = await searchGame(again, { id: 'g1', moves: MOVES }, dir, 1000);
    expect(again.searches).toHaveLength(0);
    expect(positions).toHaveLength(11);
    // Two more moves: only the two new positions
    const more = fakeEngine();
    await searchGame(more, { id: 'g1', moves: `${MOVES} Re1 b5` }, dir, 1000);
    expect(more.searches).toHaveLength(2);
  });

  it('searches again with another engine or another depth', async () => {
    const dir = tmp();
    await searchGame(fakeEngine(), { id: 'g1', moves: MOVES }, dir, 1000);
    const other = fakeEngine('Stockfish 18');
    await searchGame(other, { id: 'g1', moves: MOVES }, dir, 1000);
    expect(other.searches).toHaveLength(11);
    const deeper = fakeEngine('Stockfish 18');
    await searchGame(deeper, { id: 'g1', moves: MOVES }, dir, 2000);
    expect(deeper.searches).toHaveLength(11);
  });

  it('marks the end of a game instead of searching it', async () => {
    const dir = tmp();
    const e = fakeEngine();
    const { positions } = await searchGame(e, { id: 'mate', moves: 'f3 e5 g4 Qh4#' }, dir, 1000);
    expect(positions[4]).toEqual({ end: 'mate' });
    expect(e.searches).toHaveLength(4);
  });
});

describe('quickSearches', () => {
  it('searches the positions asked at each quick depth, once', async () => {
    const dir = tmp();
    await searchGame(fakeEngine(), { id: 'g1', moves: MOVES }, dir, 1000);
    const e = fakeEngine();
    const alt = await quickSearches(e, { id: 'g1', moves: MOVES }, new Set([9, 10]), dir);
    expect(Object.keys(alt).sort()).toEqual(['300000', '50000']);
    expect(Object.keys(alt['50000']).sort()).toEqual(['10', '9']);
    expect(e.searches.map((s) => s.nodes)).toEqual(['50000', '50000', '300000', '300000']);
    const again = fakeEngine();
    await quickSearches(again, { id: 'g1', moves: MOVES }, new Set([9, 10]), dir);
    expect(again.searches).toHaveLength(0);
    // The reference search keeps them while the moves stay the same
    const ref = await searchGame(fakeEngine(), { id: 'g1', moves: MOVES }, dir, 1000);
    expect(Object.keys(ref.alt['50000'])).toHaveLength(2);
  });

  it('searches only the plies the game has', async () => {
    const dir = tmp();
    const moves = 'f3 e5 g4 Qh4#';
    await searchGame(fakeEngine(), { id: 'mate', moves }, dir, 1000);
    // Ply 4 is the mating move (its position before it is searched); there is no ply 9
    const e = fakeEngine();
    const alt = await quickSearches(e, { id: 'mate', moves }, new Set([4, 9]), dir);
    expect(Object.keys(alt['50000'])).toEqual(['4']);
    expect(e.searches).toHaveLength(2);
  });
});

describe('isAnalysable and legalMoves', () => {
  it('leaves out a game whose moves do not replay', () => {
    expect(legalMoves(MOVES)).toBe(true);
    expect(legalMoves('e4 e5 Ke3 Ke6 Kd4 Kd5 Kc5 Kc4 Kb6 Kb4 Qh5')).toBe(false);
    expect(isAnalysable({ variant: 'standard', status: 'mate', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Qxa1' })).toBe(false);
    expect(isAnalysable({ variant: 'standard', status: 'mate', moves: MOVES })).toBe(true);
  });
});

describe('tournamentGames', () => {
  it('leaves out archived games not decided on the board, and reads every link form', () => {
    const list = tournamentGames({
      tournament: { season: 'Stagione 2' },
      games: [
        { url: 'https://lichess.org/abcdEFGH/black' },
        { url: 'https://lichess.org/ijklMNOPqrst' },
        { url: '', lichess: { id: 'zzzzZZZZ' } },
        { url: 'https://lichess.org/training' },
      ],
      seasons: [
        {
          docId: 's1',
          season: 'Stagione 1',
          games: [{ id: 'aaaaaaaa', status: 'mate' }, { id: 'bbbbbbbb', status: 'decided' }, { id: 'cccccccc', status: 'doubleLoss' }, { status: 'forfeit' }],
        },
      ],
    });
    expect(list.map((g: { id: string }) => g.id)).toEqual(['aaaaaaaa', 'abcdEFGH', 'ijklMNOP', 'zzzzZZZZ']);
  });
});

describe('bandOf', () => {
  it('says nothing without quick searches', () => {
    expect(bandOf([{ records: [], alt: {} }])).toEqual([
      { nodes: 50000, match: 0, choice: 0 },
      { nodes: 300000, match: 0, choice: 0 },
    ]);
  });
});
