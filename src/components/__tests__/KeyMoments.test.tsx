import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { KeyMoments } from '../KeyMoments';
import { GameAnalysis } from '../../types';

const fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const analysis: GameAnalysis = {
  v: 2,
  id: 'AbCd1234',
  curve: [...Array(21).fill(50), ...Array(20).fill(75), ...Array(20).fill(100)],
  turns: [{ ply: 25, color: 'black', san: 'Nxe5', uci: 'f6e4', fen, bestSan: 'Qf3', bestUci: 'd8f6', before: 50, after: 20 }],
  best: [{ ply: 9, color: 'white', san: 'Nc3', uci: 'b1c3', fen, after: 50, gap: 12 }],
  swings: 1,
  phases: { middle: 20, end: 45 },
};

describe('KeyMoments', () => {
  const html = renderToStaticMarkup(<KeyMoments analysis={analysis} names={{ white: 'Anna', black: 'Bruno' }} state={{ status: 'resign', winner: 'white' }} />);

  it('tells the whole game phase by phase, then how it ended', () => {
    expect(html).toContain("<p>Si esce dall&#x27;apertura in equilibrio.</p><p>Nel mediogioco Anna prende il vantaggio.</p><p>Nel finale Anna conserva il vantaggio.</p>");
    expect(html).toContain('Bruno abbandona alla mossa 30.');
  });

  it('shows one moment at a time on a big board, the first one first', () => {
    expect(html).toContain('<span>1 di 2</span>');
    expect(html).toContain('5. \u2658\uFE0Ec3 · La mossa di Anna');
    expect(html).not.toContain('La svolta</strong>');
    expect(html.match(/class="mini-board/g)).toHaveLength(1);
    // the players by their side of the board, Black above and White below, the one who moves marked
    expect(html).toMatch(/km-player"><span class="dot b"[^]*?km-player-name">Bruno<[^]*?<svg class="mini-board[^]*?km-player is-to-move"><span class="dot w"[^]*?km-player-name">Anna<\/span><span class="km-to-move">muove/);
    // with the files and ranks, each in the colour of the other square
    expect(html).toContain('<text x="94" y="792" text-anchor="end" class="on-dark">a</text>');
    expect(html).toContain('<text x="6" y="26" class="on-light">8</text>');
    expect(html).toContain('<text x="6" y="726" class="on-dark">1</text>');
    // one dot per moment to jump to it, the arrows to go back and forth
    expect(html.match(/class="km-nav-dot /g)).toHaveLength(2);
    expect(html).toContain('disabled="" aria-label="Momento precedente"');
    // and a button beside the count, not among the arrows, to play the move again on the board
    expect(html).toMatch(/km-viewer-head-end"><button type="button" class="km-replay" aria-label="Rivedi la mossa">[^]*?<\/button><span>1 di 2<\/span>/);
    expect(html).not.toMatch(/km-nav"[^]*?Rivedi la mossa/);
  });

  it('draws the arrows of a turn one after the other: the move played, then the engine\'s', () => {
    const turn = renderToStaticMarkup(<KeyMoments analysis={{ ...analysis, best: [] }} names={{ white: 'Anna', black: 'Bruno' }} />);
    expect(turn).toMatch(/<g class="mb-arrow is-played is-animated" style="[^"]*--mb-order:0"><line [^>]*pathLength="1"[^]*<g class="mb-arrow is-best is-animated" style="[^"]*--mb-order:1">/);
  });

  it('plays the move on the board: the piece slides from its square to the target', () => {
    // 5. Nc3, the first moment: the knight drawn on c3, sliding there from b1
    expect(html).toContain('<g class="mb-slide" style="--mb-sx:-100px;--mb-sy:200px"><svg x="200" y="500"');
    expect(html).toContain('class="mini-board is-animated"');
    expect(html).toContain('aria-label="Posizione dopo 5.');
  });

  it('marks the king mated in red, and only on a mate', () => {
    // Fool's mate: 2... Qh4#, the white king on e1
    const finish = { ply: 4, color: 'black', san: 'Qh4#', uci: 'd8h4', fen: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2' } as GameAnalysis['finish'];
    const mate = renderToStaticMarkup(<KeyMoments analysis={{ ...analysis, turns: [], best: [], finish }} names={{ white: 'Anna', black: 'Bruno' }} />);
    expect(mate).toMatch(/<g class="mb-mate">[^]*?<rect x="400" y="700" width="100" height="100" fill="url\(#mb-mate-/);
    expect(html).not.toContain('mb-mate');
  });

  it('tells an older analysis, without the facts, in plain words', () => {
    const v1 = renderToStaticMarkup(<KeyMoments analysis={{ ...analysis, v: 1, phases: undefined }} names={{ white: 'Anna', black: 'Bruno' }} />);
    expect(v1).toContain('Anna trova \u2658\uFE0Ec3, la mossa che tiene l&#x27;equilibrio.');
    // no phases: no story by phase, the moments still on the board
    expect(v1).not.toContain('Nel mediogioco');
    expect(v1).toContain('<span>1 di 2</span>');
  });

  it('with no moment to show, tells the phases only and shows no board', () => {
    const quiet = renderToStaticMarkup(
      <KeyMoments analysis={{ ...analysis, turns: [], best: [], swings: 0 }} names={{ white: 'Anna', black: 'Bruno' }} state={{ status: 'draw' }} />
    );
    expect(quiet).toContain('Nessuna svolta improvvisa');
    // the curve ends with White far ahead: a draw agreed all the same, said
    expect(quiet).toContain('Patta alla mossa 30, anche se Anna era in vantaggio.');
    expect(quiet).not.toContain('km-viewer');
    expect(quiet).not.toContain('mini-board');
  });

  it('shows promotions and mates missed on the board, and no streak', () => {
    const more = {
      ...analysis,
      streaks: [{ color: 'black', from: 30, to: 50, moves: 11 }],
      promotions: [{ ply: 55, color: 'white', san: 'e8=Q', uci: 'e7e8q', fen }],
      missed: [{ ply: 57, color: 'white', san: 'Qg8+', uci: 'e8g8', bestSan: 'Qf7#', bestUci: 'e8f7', fen, mate: 1 }],
    } as GameAnalysis;
    const html = renderToStaticMarkup(<KeyMoments analysis={more} names={{ white: 'Anna', black: 'Bruno' }} />);
    // a streak in an analysis saved before (like the engine: a word that would invite talk of cheating) is not told
    expect(html).not.toContain('come il motore');
    expect(html).toContain('<span>1 di 4</span>');
    expect(html).toContain('aria-label="28. e8=\u2655\uFE0E · La promozione"');
    expect(html).toContain('class="km-nav-dot is-missed"');
  });
});
