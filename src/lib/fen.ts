// Piece placement of a FEN as 8 rows (rank 8 first) of 8 squares: a piece letter or null.
// Returns null when the placement is not a valid 8×8 board.
export function parseFenBoard(fen: string): (string | null)[][] | null {
  const placement = fen.trim().split(/\s+/)[0] ?? '';
  const ranks = placement.split('/');
  if (ranks.length !== 8) return null;
  const board: (string | null)[][] = [];
  for (const rank of ranks) {
    const row: (string | null)[] = [];
    for (const ch of rank) {
      if (/[1-8]/.test(ch)) row.push(...Array<null>(Number(ch)).fill(null));
      else if (/[prnbqk]/i.test(ch)) row.push(ch);
      else return null;
    }
    if (row.length !== 8) return null;
    board.push(row);
  }
  return board;
}

// A square ("e4") as [row, column] of parseFenBoard: row 0 is rank 8
const cell = (sq: string): [number, number] => [56 - sq.charCodeAt(1), sq.charCodeAt(0) - 97];

// What a move does on the board, to draw it: the pieces that slide (the king and its rook when
// castling), the square of the piece taken (behind the target for a pawn taken en passant) and the
// piece a pawn becomes. uci as Lichess and the engine write it ("e2e4", "e1g1", "e7e8q").
// Null when the move does not fit the board.
export interface BoardMove {
  slides: { piece: string; from: [number, number]; to: [number, number] }[];
  taken?: [number, number];
  promotion?: string;
}

export function boardMove(board: (string | null)[][], uci: string): BoardMove | null {
  const m = uci.match(/^([a-h][1-8])([a-h][1-8])([qrbn])?$/);
  if (!m) return null;
  const [fr, fc] = cell(m[1]);
  const [tr, tc] = cell(m[2]);
  const piece = board[fr][fc];
  if (!piece || (fr === tr && fc === tc)) return null;
  const kind = piece.toLowerCase();
  const slides: BoardMove['slides'] = [{ piece, from: [fr, fc], to: [tr, tc] }];
  let taken: [number, number] | undefined = board[tr][tc] ? [tr, tc] : undefined;
  if (kind === 'p' && fc !== tc && !board[tr][tc] && board[fr][tc]) taken = [fr, tc];
  if (kind === 'k' && fr === tr && Math.abs(tc - fc) === 2) {
    const rc = tc > fc ? 7 : 0;
    const rook = board[fr][rc];
    if (rook) slides.push({ piece: rook, from: [fr, rc], to: [fr, (fc + tc) / 2] });
  }
  const promotion = m[3] && kind === 'p' ? (piece === 'P' ? m[3].toUpperCase() : m[3]) : undefined;
  return { slides, ...(taken ? { taken } : {}), ...(promotion ? { promotion } : {}) };
}
