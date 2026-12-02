import React, { useId } from 'react';
import { boardMove, parseFenBoard } from '../lib/fen';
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
// The square of a piece on the board, as [row, column]
function findPiece(board: (string | null)[][], piece: string): [number, number] | null {
  for (let r = 0; r < 8; r++) {
    const c = board[r].indexOf(piece);
    if (c >= 0) return [r, c];
  }
  return null;
}

// A piece sliding from one square to another: drawn on its target, moved back to where it came from
// while the animation waits, then along with the arrow of its move (no CSS transform on a nested <svg>:
// on its <g>)
function Slide({ piece, from, to, className = '' }: { piece: string; from: [number, number]; to: [number, number]; className?: string }) {
  const style = { '--mb-sx': `${(from[1] - to[1]) * 100}px`, '--mb-sy': `${(from[0] - to[0]) * 100}px` } as React.CSSProperties;
  return (
    <g className={`mb-slide ${className}`.trim()} style={style}>
      <StauntonPiece piece={piece} x={to[1] * 100} y={to[0] * 100} size={100} />
    </g>
  );
}

// coords: the files and ranks on the board, for a board shown big;
// move (uci, "e2e4"): a move made on the board, shown in the position after it;
// mate: that move gives checkmate, the king it mates in a red glow once the piece has arrived;
// animated: the move's pieces slide to their squares and the arrows draw themselves, one after the
// other, when the board appears (with prefers-reduced-motion, the board as it ends)
export function MiniBoard({
  fen,
  label,
  faded = false,
  arrows = [],
  coords = false,
  move,
  mate = false,
  animated = false,
}: {
  fen: string;
  label: string;
  faded?: boolean;
  arrows?: BoardArrow[];
  coords?: boolean;
  move?: string;
  mate?: boolean;
  animated?: boolean;
}) {
  // The glow's gradient needs an id of its own on each board
  const glowId = `mb-mate-${useId().replace(/:/g, '')}`;
  const board = parseFenBoard(fen);
  if (!board) return null;
  const made = move ? boardMove(board, move) : null;
  const moving = (r: number, c: number) => !!made?.slides.some((s) => s.from[0] === r && s.from[1] === c);
  const taken = (r: number, c: number) => made?.taken?.[0] === r && made.taken[1] === c;
  // The king mated: the other side's, which the move does not move
  const mover = made?.slides[0].piece;
  const mated = mate && mover ? findPiece(board, mover === mover.toUpperCase() ? 'k' : 'K') : null;
  return (
    <svg className={`mini-board${faded ? ' is-faded' : ''}${animated ? ' is-animated' : ''}`} viewBox="0 0 800 800" role="img" aria-label={label}>
      {board.map((row, r) =>
        row.map((_, c) => <rect key={`${r}-${c}`} x={c * 100} y={r * 100} width="100" height="100" className={(r + c) % 2 === 0 ? 'mb-light' : 'mb-dark'} />)
      )}
      {mated && (
        <g className="mb-mate">
          <defs>
            <radialGradient id={glowId}>
              <stop offset="0%" stopColor="#ff2a1a" stopOpacity="1" />
              <stop offset="35%" stopColor="#e3261a" stopOpacity="1" />
              <stop offset="95%" stopColor="#a90000" stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect x={mated[1] * 100} y={mated[0] * 100} width="100" height="100" fill={`url(#${glowId})`} />
        </g>
      )}
      {board.map((row, r) =>
        row.map((piece, c) =>
          piece && !moving(r, c) ? (
            <g key={`${r}-${c}`} className={taken(r, c) ? 'mb-taken' : undefined}>
              <StauntonPiece piece={piece} x={c * 100} y={r * 100} size={100} />
            </g>
          ) : null
        )
      )}
      {made?.slides.map((s, i) => (
        <Slide key={`slide-${i}`} {...s} className={i === 0 && made.promotion ? 'mb-taken' : ''} />
      ))}
      {made?.promotion && (
        <g className="mb-promoted">
          <StauntonPiece piece={made.promotion} x={made.slides[0].to[1] * 100} y={made.slides[0].to[0] * 100} size={100} />
        </g>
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
