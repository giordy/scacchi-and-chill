import { describe, expect, it } from 'vitest';
import { boardMove, parseFenBoard } from '../fen';

const board = (fen: string) => parseFenBoard(fen)!;

describe('boardMove', () => {
  it('slides the piece moved, and takes the piece on its target', () => {
    const b = board('rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2');
    expect(boardMove(b, 'e4d5')).toEqual({ slides: [{ piece: 'P', from: [4, 4], to: [3, 3] }], taken: [3, 3] });
    expect(boardMove(b, 'g1f3')).toEqual({ slides: [{ piece: 'N', from: [7, 6], to: [5, 5] }] });
  });

  it('slides the rook too when castling, on either side', () => {
    const b = board('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    expect(boardMove(b, 'e1g1')?.slides[1]).toEqual({ piece: 'R', from: [7, 7], to: [7, 5] });
    expect(boardMove(b, 'e8c8')?.slides[1]).toEqual({ piece: 'r', from: [0, 0], to: [0, 3] });
  });

  it('takes a pawn en passant behind the target', () => {
    const b = board('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');
    expect(boardMove(b, 'e5d6')?.taken).toEqual([3, 3]);
  });

  it('turns a pawn into the piece it promotes to, in its colour', () => {
    expect(boardMove(board('4k3/P7/8/8/8/8/8/4K3 w - - 0 1'), 'a7a8q')?.promotion).toBe('Q');
    expect(boardMove(board('4k3/8/8/8/8/8/p7/4K3 b - - 0 1'), 'a2a1n')?.promotion).toBe('n');
  });

  it('gives up on a move that does not fit the board', () => {
    const b = board('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
    expect(boardMove(b, 'a1a2')).toBeNull();
    expect(boardMove(b, 'e1')).toBeNull();
  });
});
