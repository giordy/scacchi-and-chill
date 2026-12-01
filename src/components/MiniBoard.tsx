import React from 'react';
import { parseFenBoard } from '../lib/fen';
import { GamePhase } from '../lib/phase';
import { StauntonPiece } from './StauntonPiece';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

// An arrow on the board, from square to square ("e2", "e4"): the move played or the engine's
export interface BoardArrow {
  from: string;
  to: string;
  kind: 'played' | 'best';
}

const centre = (sq: string) => ({ x: (sq.charCodeAt(0) - 97) * 100 + 50, y: (56 - sq.charCodeAt(1)) * 100 + 50 });

// A straight arrow with its head drawn as a triangle (no <marker>: its id would clash between boards).
// Animated, it draws itself from its square to the target: the line grows (its dash, over a pathLength
// of 1) while the head slides with its tip, both on the same timing; order staggers the arrows of a board
function Arrow({ from, to, kind, animated, order }: BoardArrow & { animated: boolean; order: number }) {
  const a = centre(from);
  const b = centre(to);
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (!len) return null;
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  const head = 34;
  const end = { x: b.x - ux * head, y: b.y - uy * head };
  const side = { x: -uy * 26, y: ux * 26 };
  const motion = animated
    ? ({ '--mb-dx': `${(a.x - end.x).toFixed(1)}px`, '--mb-dy': `${(a.y - end.y).toFixed(1)}px`, '--mb-order': order } as React.CSSProperties)
    : undefined;
  return (
    <g className={`mb-arrow is-${kind}${animated ? ' is-animated' : ''}`} style={motion}>
      <line x1={a.x} y1={a.y} x2={end.x} y2={end.y} strokeWidth="16" strokeLinecap="round" pathLength={animated ? 1 : undefined} />
      <polygon points={`${b.x},${b.y} ${end.x + side.x},${end.y + side.y} ${end.x - side.x},${end.y - side.y}`} />
    </g>
  );
}

// The files under the board and the ranks on its side, inside the edge squares as on Lichess: a help
// to follow the moves for whoever does not know the board by heart
function Coordinates() {
  return (
    <g className="mb-coords" aria-hidden="true">
      {'abcdefgh'.split('').map((f, c) => (
        <text key={f} x={c * 100 + 94} y={792} textAnchor="end" className={(7 + c) % 2 === 0 ? 'on-light' : 'on-dark'}>
          {f}
        </text>
      ))}
      {[8, 7, 6, 5, 4, 3, 2, 1].map((n, r) => (
        <text key={n} x={6} y={r * 100 + 26} className={r % 2 === 0 ? 'on-light' : 'on-dark'}>
          {n}
        </text>
      ))}
    </g>
  );
}

// faded: a picture rather than a real result (the starting position of a game still to play);
// coords: the files and ranks on the board, for a board shown big;
// animated: the arrows draw themselves one after the other when the board appears
export function MiniBoard({
  fen,
  label,
  faded = false,
  arrows = [],
  coords = false,
  animated = false,
}: {
  fen: string;
  label: string;
  faded?: boolean;
  arrows?: BoardArrow[];
  coords?: boolean;
  animated?: boolean;
}) {
  const board = parseFenBoard(fen);
  if (!board) return null;
  return (
    <svg className={`mini-board${faded ? ' is-faded' : ''}`} viewBox="0 0 800 800" role="img" aria-label={label}>
      {board.map((row, r) =>
        row.map((piece, c) => (
          <g key={`${r}-${c}`} transform={`translate(${c * 100} ${r * 100})`}>
            <rect width="100" height="100" className={(r + c) % 2 === 0 ? 'mb-light' : 'mb-dark'} />
            {piece && (
              <StauntonPiece piece={piece} size={100} />
            )}
          </g>
        ))
      )}
      {coords && <Coordinates />}
      {arrows.map((ar, i) => (
        <Arrow key={`${ar.kind}-${ar.from}${ar.to}`} {...ar} animated={animated} order={i} />
      ))}
    </svg>
  );
}

const PHASE_PIECE: Record<GamePhase, string> = { opening: 'P', middlegame: 'N', endgame: 'K' };

// Ongoing game: never the real position (Lichess shows it a few plies late), only an empty faded
// board with a big piece for the phase (pawn, knight, king); the card says the phase in words.
// Without a phase from Lichess it shows a knight.
export function PhaseTile({ phase, label }: { phase?: GamePhase; label: string }) {
  return (
    <svg className="mini-board phase-tile" viewBox="0 0 800 800" role="img" aria-label={label}>
      {Array.from({ length: 64 }, (_, i) => {
        const r = Math.floor(i / 8);
        const c = i % 8;
        return <rect key={i} x={c * 100} y={r * 100} width="100" height="100" className={(r + c) % 2 === 0 ? 'mb-light' : 'mb-dark'} />;
      })}
      <rect width="800" height="800" className="pt-veil" />
      <StauntonPiece piece={phase ? PHASE_PIECE[phase] : 'N'} x={160} y={150} size={480} />
    </svg>
  );
}
