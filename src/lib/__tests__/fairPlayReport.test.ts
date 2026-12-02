import { describe, expect, it } from 'vitest';
import { EngineMatchGame, EngineMatchIndex } from '../engineMatch';
import { assess, fairPlayReportHtml } from '../fairPlayReport';
// @ts-expect-error a Node script without types
import { encodeMoves } from '../../../scripts/fair-play.mjs';

// Ten moves each of opening, then `n` plies from move 11 on, all real choices in play; White plays the
// engine's move with probability `white`, Black with `black` (every k-th move, deterministically)
function game(id: string, white: string, black: string, n: number, whiteEvery: number, blackEvery: number, at = 1000): EngineMatchGame {
  const records = Array.from({ length: 20 + n }, (_, i) => {
    const ply = i + 1;
    const late = i >= 20;
    const k = Math.floor((i - 20) / 2);
    const every = i % 2 === 0 ? whiteEvery : blackEvery;
    return {
      ply,
      san: 'e4',
      best: 'd4',
      analysed: true,
      top1: late && every > 0 && k % every === 0,
      top3: true,
      inPlay: true,
      forced: false,
      choice: late,
      cpLoss: 20,
      loss: 2,
    };
  });
  return { id, season: 'S', at, status: 'resign', winner: 'white', white, black, finished: true, m: encodeMoves(records) };
}

const index: EngineMatchIndex = {
  at: '2026-12-02T10:00:00Z',
  engine: 'Stockfish 19',
  nodes: 800000,
  fromMove: 11,
  names: { anna: 'Anna <A&B>', bruno: 'Bruno', carla: 'Carla', dario: 'Dario' },
  band: [
    { nodes: 50000, match: 77, choice: 65 },
    { nodes: 300000, match: 83, choice: 74 },
  ],
  seasons: [],
};

// anna (White) plays every engine move; the others one in four
const field = [
  game('g1', 'anna', 'bruno', 40, 1, 4),
  game('g2', 'anna', 'carla', 40, 1, 4),
  game('g3', 'bruno', 'carla', 40, 4, 4),
  game('g4', 'dario', 'bruno', 40, 2, 4),
];

describe('assess', () => {
  it('puts a player as high as an engine user in the engine band', () => {
    const a = assess('anna', field, index);
    expect(a.verdict).toBe('engine');
    expect(a.subject).toMatchObject({ positions: 40, choices: 40, choiceTop1: 40 });
    expect(a.band).toEqual({ match: [77, 83], choice: [65, 74] });
    expect(a.oneGameShare).toBe(0.5);
  });

  it('puts a player clearly above the others, but far from an engine, above the average', () => {
    // dario: one in two, against players at one in four; enough games for a narrow interval
    const games = [field[2], field[3], game('g5', 'dario', 'carla', 60, 2, 4), game('g6', 'dario', 'bruno', 60, 2, 4)];
    expect(assess('dario', games, index).verdict).toBe('above');
  });

  it('finds nothing in a player like the others', () => {
    expect(assess('carla', field, index).verdict).toBe('normal');
  });

  it('says nothing with few positions', () => {
    expect(assess('anna', [game('g1', 'anna', 'bruno', 20, 1, 4)], index).verdict).toBe('few');
  });

  it('gives the best of the others without saying who', () => {
    expect(assess('anna', field, index).bestOther).toBe(50);
  });
});

describe('fairPlayReportHtml', () => {
  const html = fairPlayReportHtml({ player: 'anna', games: field, index, period: 'Stagione 2', title: 'Scacchi & Chill' });

  it("shows the player's name, escaped, the verdict and the period", () => {
    expect(html).toContain('Analisi delle partite di Anna &lt;A&amp;B&gt;');
    expect(html).toContain('Nella fascia di chi usa un motore');
    expect(html).toContain('Scacchi &amp; Chill · Stagione 2');
    expect(html).toContain('65–74%');
    expect(html).toContain('<strong>Non ovvie</strong>');
  });

  it("names the opponents of the player's games, never another player's numbers", () => {
    expect(html).toContain('<td class="l">Bruno</td><td class="l">bianco</td>');
    expect(html).toContain('Gli altri giocatori, insieme');
    // dario played no game with anna: he does not appear at all
    expect(html).not.toContain('Dario');
  });

  it('says when most positions come from one game', () => {
    const one = fairPlayReportHtml({ player: 'anna', games: [game('g1', 'anna', 'bruno', 60, 1, 4), game('g3', 'bruno', 'carla', 40, 4, 4)], index, period: 'P', title: 'T' });
    expect(one).toContain('viene da una sola partita');
    expect(html).not.toContain('viene da una sola partita');
  });
});
