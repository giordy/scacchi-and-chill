import { describe, expect, it } from 'vitest';
import { EngineMatchGame, MatchSummary, PlayerGame } from '../engineMatch';
import { LICHESS_REPORT_URL, lichessReportMessage, profileFacts, suggestedGames } from '../lichessReport';

const summary = (positions: number, top1: number, choices = 0, choiceTop1 = 0): MatchSummary => ({
  positions,
  top1,
  choices,
  choiceTop1,
  nonObvious: 0,
  nonObviousTop1: 0,
  cpLoss: 20,
  mistakes: 0,
  opening: 0,
  openingTop1: 0,
});

// One side of a game, as gamesOf gives it
function side(id: string, at: string, color: 'white' | 'black', s: MatchSummary, o: Partial<EngineMatchGame> = {}): PlayerGame {
  const game: EngineMatchGame = { id, season: 'S', at: Date.parse(at), status: 'resign', winner: color, white: 'x', black: 'y', finished: true, m: '', ...o };
  return { game, color, opponent: 'bruno', moves: [], summary: s };
}

describe('profileFacts', () => {
  it("reads the account's creation, its games and its rated kinds, most first", () => {
    const facts = profileFacts({
      createdAt: Date.parse('2026-03-21'),
      count: { all: 16 },
      perfs: { rapid: { games: 1 }, correspondence: { games: 2 }, puzzle: { games: 40 }, blitz: { games: 0 } },
    });
    expect(facts).toEqual({ createdAt: Date.parse('2026-03-21'), total: 16, perfs: [{ name: 'correspondence', games: 2 }, { name: 'rapid', games: 1 }] });
    expect(profileFacts(undefined)).toBeNull();
  });
});

describe('suggestedGames', () => {
  it('ticks the games closest to the engine with enough positions, at most four', () => {
    const games = [
      side('a', '2026-09-01', 'white', summary(24, 19)), // 79%
      side('b', '2026-09-02', 'black', summary(2, 2)), // too few positions
      side('c', '2026-09-03', 'white', summary(7, 5, 5, 4)), // 71%
      side('d', '2026-09-04', 'black', summary(12, 6, 7, 1)), // 50%, few real choices found
      side('e', '2026-09-05', 'white', summary(10, 6, 5, 3)), // 60%, 3 real choices of 5
    ];
    expect(suggestedGames(games)).toEqual(['a', 'c', 'e']);
  });
});

describe('lichessReportMessage', () => {
  const games = [
    side('early001', '2026-03-21', 'white', summary(4, 0)),
    side('clean001', '2026-09-25', 'black', summary(7, 5)),
    side('cheat001', '2026-10-08', 'white', summary(24, 19), { status: 'cheat', winner: 'white' }),
  ];
  const base = {
    handle: 'player1',
    games,
    selected: ['cheat001', 'clean001'],
    since: Date.parse('2026-09-01'),
    profile: { createdAt: Date.parse('2026-03-21'), total: 16, perfs: [{ name: 'correspondence', games: 2 }] },
    strength: 'engine' as const,
  };

  it('gives the context and the chosen games in order, without our numbers', () => {
    const text = lichessReportMessage(base);
    expect(text).toContain('a review of the account player1.');
    expect(text).toContain('- The account was created in March 2026.\n- It has played 16 games on Lichess (rated: 2 correspondence); 3 of them are finished games of our tournament.');
    expect(text).toContain('- Its first game in our tournament was on 21 March 2026.');
    expect(text).toContain('- From 1 September 2026 on, its moves look much closer to the engine');
    expect(text.indexOf('lichess.org/clean001')).toBeLessThan(text.indexOf('lichess.org/cheat001'));
    expect(text).not.toContain('early001');
    expect(text).not.toContain('%');
    expect(text.endsWith('Thank you.')).toBe(true);
  });

  it('says that a game closed for cheating was against the opponent, or against the account', () => {
    expect(lichessReportMessage(base)).toContain(
      `- https://lichess.org/cheat001 – please note: this game ended with "cheat detected" against its opponent (Black). I am not reporting the opponent; I include this game only because of player1's own moves as White.`
    );
    const lost = lichessReportMessage({ ...base, games: [side('cheat001', '2026-10-08', 'white', summary(24, 19), { status: 'cheat', winner: 'black' })], selected: ['cheat001'] });
    expect(lost).toContain('- https://lichess.org/cheat001 – this game already ended with "cheat detected" against player1.');
  });

  it('adds our numbers only when asked, with the time before the change', () => {
    const text = lichessReportMessage({
      ...base,
      numbers: { engine: 'Stockfish 19', fromMove: 11, before: summary(25, 12), player: summary(34, 27), others: summary(450, 162) },
    });
    expect(text).toContain(
      "it played the engine's first choice in 48% of 25 positions before 1 September 2026, and in 79% of 34 positions from then on; the other players in the tournament: 36%."
    );
  });

  it('works without the profile, the period or any game, and keeps the note', () => {
    const text = lichessReportMessage({ handle: 'p', games: [], selected: [], profile: null, note: '  They say they study with an app.  ', strength: 'engine' });
    expect(text).not.toContain('created');
    expect(text).toContain('- It has 0 finished games in our tournament.');
    const noTotal = lichessReportMessage({ ...base, profile: { createdAt: Date.parse('2026-03-21'), perfs: [{ name: 'rapid', games: 1 }] } });
    expect(noTotal).toContain('- It has 3 finished games in our tournament; its rated games on Lichess: 1 rapid.');
    expect(text).not.toContain('Games I would ask');
    expect(text).toContain('- Its moves look much closer to the engine');
    expect(text).toContain('\n\nThey say they study with an app.\n\n');
  });

  it('claims no more than the numbers say', () => {
    const above = lichessReportMessage({ ...base, strength: 'above' });
    expect(above).toContain('- From 1 September 2026 on, its moves look closer to the engine than those of the other players in the tournament.');
    expect(above).not.toContain('much closer');
    expect(above).not.toContain('years of experience');
  });

  it('links the report page with the account', () => {
    expect(LICHESS_REPORT_URL('a b')).toBe('https://lichess.org/report?username=a%20b');
  });
});
