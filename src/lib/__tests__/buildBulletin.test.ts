import { describe, expect, it } from 'vitest';
import { buildBulletin, phrasePicker } from '../bulletin';
import { defaultConfig } from '../config';
import { applyWithdrawals } from '../withdrawals';
import { pillsburyRace } from '../pillsbury';
import { tournamentElo } from '../tournamentElo';
import { withScheduledGames } from '../publicGames';
import { AppConfig, HistoryGame, LichessExportGame, SeasonArchive } from '../../types';

const players = ['anna', 'bruno', 'carla', 'dario', 'elena', 'fabio'].map((h) => ({ handle: h, name: h[0].toUpperCase() + h.slice(1) }));
const config: AppConfig = { ...defaultConfig, players, numberEmojis: [] };
// A past season where Fabio beat Elena again and again: in the Elo del torneo he is well ahead
const pastSeason = (wins: number): SeasonArchive => ({
  id: 'stagione-1', season: 'Stagione 1', title: 'T', archivedAt: '2026-01-01', gamesPlayed: wins,
  standings: players.map((p) => ({ handle: p.handle, name: p.name, played: 0, won: 0, drawn: 0, lost: 0, points: 0, sb: 0 })),
  games: Array.from({ length: wins }, (_, i) => ({ round: String(i + 1), white: 'fabio', black: 'elena', result: '1-0' as const, end: i + 1 })),
});
const url = (id: string) => `https://lichess.org/${id}`;
const first = () => 0; // always the first phrase of each list
const NOW = Date.UTC(2026, 10, 5, 12);

const finished = (id: string, winner: 'white' | 'black' | undefined, extra: Partial<LichessExportGame> = {}): LichessExportGame => ({
  id,
  status: winner ? 'resign' : 'draw',
  winner,
  moves: Array.from({ length: 60 }, () => 'e4').join(' '),
  ...extra,
});

describe('buildBulletin', () => {
  it('describes every kind of game of an open round', () => {
    const games: HistoryGame[] = [
      { round: '2', white: 'anna', black: 'bruno', url: url('pppppppp'), createdAt: NOW - 3600e3 }, // not accepted
      { round: '2', white: 'carla', black: 'dario', url: url('oooooooo') }, // ongoing
      { round: '2', white: 'elena', black: 'fabio', url: url('ffffffff') }, // finished, an upset
    ];
    const states: Record<string, LichessExportGame> = {
      oooooooo: { id: 'oooooooo', status: 'started', moves: Array.from({ length: 45 }, () => 'e4').join(' '), division: { middle: 20 } },
      ffffffff: finished('ffffffff', 'white', {
        opening: { name: 'Caro-Kann Defense: Campomanes Attack' },
        players: { white: { rating: 1400 }, black: { rating: 1600 } },
      }),
    };
    const siteUrl = 'https://example.org/';
    const matchesUrl = 'https://example.org/#/partite';
    const b = buildBulletin({ round: '2', games, states, history: games, config, expiryDays: 2, now: NOW, random: first, seasons: [pastSeason(4)], siteUrl, matchesUrl });
    expect(b.isComplete).toBe(false);
    // single link to the site's Partite tab (no duplicate infoLine)
    expect(b.text).toContain(`🌐 Partite live, mosse e classifica: ${matchesUrl}`);
    expect(b.text).not.toContain(defaultConfig.statusPhrases.infoLine!);
    expect(b.text).toContain('📊 *Aggiornamento Turno 2*\n1 finita · 1 in corso · 1 da avviare');
    expect(b.text).toContain('⏳ *Anna* – *Bruno*: da avviare');
    // the deadline once, under the games, with the games still to accept
    expect(b.text).toMatch(/⏳ \*Da accettare entro \w+ \d+\/\d+ alle \d\d:\d\d:\* Anna–Bruno/);
    expect(b.text.match(/alle \d\d:\d\d/g)).toHaveLength(1);
    expect(b.text).toContain('♟️ *Carla* – *Dario*\n   più di 20 mosse, nel mediogioco');
    expect(b.text).toContain('✅ *Elena* – *Fabio* *(1-0)*');
    // Openings and colpacci are not in the weekly update
    expect(b.text).not.toContain('Caro-Kann');
    expect(b.text).not.toContain('Colpaccio');
    const end = games.slice(2); // the round with only Elena–Fabio: finished
    const e = buildBulletin({ round: '2', games: end, states, history: end, config, expiryDays: 2, now: NOW, random: first, seasons: [pastSeason(4)], siteUrl, matchesUrl });
    expect(e.isComplete).toBe(true);
    // round-end points to the site home (full standings, replay, key moments)
    expect(e.text).toContain(`🌐 Classifica completa, replay e momenti chiave: ${siteUrl}`);
    expect(e.text).not.toContain('Partite live');
    expect(e.text).toContain('1. *Elena* – *Fabio* *(1-0)*\n   💥 Colpaccio di Elena');
    // A draw against him, once he is 400 points ahead, is a colpaccio too
    const draw = { ...states, ffffffff: { ...states.ffffffff, status: 'draw', winner: undefined } };
    const d = buildBulletin({ round: '2', games: end, states: draw, history: end, config, expiryDays: 2, now: NOW, random: first, seasons: [pastSeason(12)] });
    expect(d.text).toContain('   🛡️ Colpaccio di patta: Elena');
    // Without past seasons everyone is at 1500: no colpaccio
    expect(buildBulletin({ round: '2', games: end, states, history: end, config, expiryDays: 2, now: NOW, random: first }).text).not.toContain('Colpaccio');
    expect(b.text.match(/📊/g)).toHaveLength(1);
    expect(b.details).toHaveLength(3);
    expect(b.details[1]).toContain('fase Lichess=middlegame');
  });

  it('closes a round with compact results, leader, chasers and no studies appendix', () => {
    // Round 1 gives Anna and Carla a win each: they meet in round 2, too early for a summit
    const r1: HistoryGame[] = [
      { round: '1', white: 'anna', black: 'bruno', url: url('a1a1a1a1'), lichess: finished('a1a1a1a1', 'white') },
      { round: '1', white: 'carla', black: 'dario', url: url('b1b1b1b1'), lichess: finished('b1b1b1b1', 'white') },
      { round: '1', white: 'elena', black: 'fabio', url: url('c1c1c1c1'), lichess: finished('c1c1c1c1', undefined) },
    ];
    const r2: HistoryGame[] = [
      { round: '2', white: 'anna', black: 'carla', url: url('a2a2a2a2') },
      { round: '2', white: 'bruno', black: 'elena', url: url('b2b2b2b2') },
    ];
    const states: Record<string, LichessExportGame> = {
      a2a2a2a2: finished('a2a2a2a2', 'black', { opening: { name: 'Owen Defense' } }),
      b2b2b2b2: finished('b2b2b2b2', undefined),
    };
    const b = buildBulletin({ round: '2', games: r2, states, history: [...r1, ...r2], config, expiryDays: 2, now: NOW, random: first });
    expect(b.isComplete).toBe(true);
    expect(b.text).toContain('🏁 *Turno 2 concluso!*');
    expect(b.text).toContain('1. *Anna* – *Carla* *(0-1)*\n2. *Bruno* – *Elena* *(½-½)*');
    expect(b.text).not.toContain('Scontro al vertice');
    expect(b.text).toContain('🥇 In testa Carla con 2 punti.\nSeguono Anna e Elena a 1.');
    // Full standings table and Lichess study links live on the site now
    expect(b.text).not.toContain('📈 *Classifica');
    expect(b.text).not.toContain('Studi consigliati');
    expect(b.text).not.toContain('Owen+Defense');
    expect(b.text).not.toContain('📊');
    expect(b.text).not.toContain('Da accettare');
    expect(b.text).toContain(defaultConfig.statusPhrases.infoLine!);
  });

  it('uses the stored result of finished games and shows forfeits after a withdrawal', () => {
    const games: HistoryGame[] = [
      { round: '3', white: 'anna', black: 'bruno', url: url('dddddddd'), lichess: finished('dddddddd', 'black') },
      { round: '3', white: 'carla', black: 'dario', url: '' },
    ];
    const view = applyWithdrawals(games, [
      { handle: 'dario', name: 'Dario', at: '', played: 8, total: 14, mode: 'forfeit', forfeits: [{ round: '3', white: 'carla', black: 'dario' }] },
    ]);
    const b = buildBulletin({ round: '3', games: view, states: {}, history: view, config, expiryDays: 2, now: NOW, random: first });
    expect(b.text).toContain('1. *Anna* – *Bruno* *(0-1)*');
    expect(b.text).toContain('2. *Carla* – *Dario* *(1-0)*');
    expect(b.isComplete).toBe(true);
  });

  it('says when an unaccepted link expired', () => {
    const games: HistoryGame[] = [{ round: '4', white: 'anna', black: 'bruno', url: url('eeeeeeee'), createdAt: NOW - 3 * 86400e3 }];
    const b = buildBulletin({ round: '4', games, states: {}, history: games, config, expiryDays: 2, now: NOW, random: first });
    expect(b.text).toContain('🔁 *Anna* – *Bruno*: link scaduto');
  });

  it('says until when the round goes on, with the Turni con scadenza (NOW is Thursday 5 November)', () => {
    const games: HistoryGame[] = [
      { round: '5', white: 'anna', black: 'bruno', url: url('gggggggg') },
      { round: '5', white: 'carla', black: 'dario', url: url('hhhhhhhh'), lichess: finished('hhhhhhhh', 'white') },
    ];
    const states = { gggggggg: { id: 'gggggggg', status: 'started', moves: 'e4 e5' } as LichessExportGame };
    const build = (roundEnd?: number, round = games) =>
      buildBulletin({ round: '5', games: round, states, history: games, config, expiryDays: 2, now: NOW, random: first, roundEnd }).text;
    // until the end of Sunday 8 November in Italy
    const end = Date.UTC(2026, 10, 8, 23);
    expect(build(end)).toContain('🗓️ *Il turno si chiude domenica 8 novembre*');
    expect(build(end)).not.toMatch(/mancano|ultimo giorno/);
    expect(build(end - 4 * 86400e3)).toContain('🗓️ *Il turno si è chiuso* mercoledì 4 novembre: le partite in corso continuano anche col turno successivo.');
    // the next round is one of the last, that wait
    expect(
      buildBulletin({ round: '5', games, states, history: games, config, expiryDays: 2, now: NOW, random: first, roundEnd: end - 4 * 86400e3, nextWait: 'final' }).text
    ).toContain('🗓️ *Il turno si è chiuso* mercoledì 4 novembre: ultime giornate, il prossimo parte quando sono finite tutte le partite.');
    expect(
      buildBulletin({ round: '5', games, states, history: games, config, expiryDays: 2, now: NOW, random: first, roundEnd: end - 4 * 86400e3, nextWait: 'busy' }).text
    ).toContain('🗓️ *Il turno si è chiuso* mercoledì 4 novembre: il prossimo parte quando chi ha già 2 partite in corso ne chiude una.');
    // without the option, or once the round is over, nothing
    expect(build()).not.toMatch(/si chiude|si è chiuso/);
    expect(build(end, games.slice(1))).not.toMatch(/si chiude|si è chiuso/);
  });
});

describe('phrasePicker', () => {
  it('uses every phrase once before repeating, even with a fixed random', () => {
    const pick = phrasePicker({ x: ['a', 'b', 'c'], none: [] }, () => 0);
    expect([pick('x'), pick('x'), pick('x'), pick('x')]).toEqual(['a', 'b', 'c', 'a']);
    expect(pick('none')).toBe('');
    expect(pick('missing')).toBe('');
  });

});

describe('buildBulletin: deadlines and phrases', () => {
  it('groups the challenges still to accept under one deadline', () => {
    const games: HistoryGame[] = [
      { round: '4', white: 'anna', black: 'bruno', url: url('gggggggg'), createdAt: NOW - 3600e3 },
      { round: '4', white: 'carla', black: 'dario', url: url('hhhhhhhh'), createdAt: NOW - 3600e3 },
      { round: '4', white: 'elena', black: 'fabio', url: url('iiiiiiii'), createdAt: NOW - 3600e3 },
    ];
    const states = { iiiiiiii: { id: 'iiiiiiii', status: 'started', moves: 'e4 e5' } as LichessExportGame };
    const b = buildBulletin({ round: '4', games, states, history: games, config, expiryDays: 2, now: NOW, random: first });
    expect(b.text).toContain('*Da accettare entro');
    expect(b.text).toContain(':* Anna–Bruno, Carla–Dario');
    expect(b.text).not.toContain('Elena–Fabio');
    // under the game lines
    expect(b.text.indexOf('Elena')).toBeLessThan(b.text.indexOf('Da accettare'));
  });

  it('asks to recreate expired challenges, without a deadline already past', () => {
    const games: HistoryGame[] = [{ round: '4', white: 'anna', black: 'bruno', url: url('jjjjjjjj'), createdAt: NOW - 5 * 86400e3 }];
    const b = buildBulletin({ round: '4', games, states: {}, history: games, config, expiryDays: 2, now: NOW, random: first });
    expect(b.text).toContain('🔁 *Anna* – *Bruno*: link scaduto');
    expect(b.text).not.toContain('Da accettare');
  });

  it('tells the race for the Trofeo Pillsbury under the leader, only at the end of the round', () => {
    // Elena, well below Fabio in the Elo del torneo, beats him: above her objective
    const games: HistoryGame[] = [{ round: '1', white: 'elena', black: 'fabio', url: url('pppppppp') }];
    const states = { pppppppp: finished('pppppppp', 'white') };
    const end = buildBulletin({ round: '1', games, states, history: games, config, expiryDays: 2, now: NOW, random: first, seasons: [pastSeason(4)] });
    expect(end.text).toContain('🥇 In testa Elena con 1 punto.');
    // With nothing else in the calendar the season is over: the winner
    expect(end.text).toContain('🏅 *Trofeo Pillsbury* a Elena, +1 punto oltre le attese');
    // With a game still to play in the calendar, the race
    const more: AppConfig = { ...config, schedule: [{ round: '2', white: 'anna', black: 'bruno' }] };
    const mid = buildBulletin({ round: '1', games, states, history: games, config: more, expiryDays: 2, now: NOW, random: first, seasons: [pastSeason(4)] });
    expect(mid.text).toContain('🏅 *Trofeo Pillsbury* (punti oltre le attese): Elena +1');
    expect(end.text.indexOf('🏅 *Trofeo Pillsbury')).toBeGreaterThan(end.text.indexOf('🥇 In testa'));
    // Not during the round, nor in the first season (everyone an esordiente)
    const open: HistoryGame[] = [...games, { round: '1', white: 'anna', black: 'bruno', url: url('qqqqqqqq') }];
    expect(buildBulletin({ round: '1', games: open, states, history: open, config, expiryDays: 2, now: NOW, random: first, seasons: [pastSeason(4)] }).text).not.toContain('Pillsbury');
    expect(buildBulletin({ round: '1', games, states, history: games, config, expiryDays: 2, now: NOW, random: first }).text).not.toContain('Pillsbury');
  });

  it('measures the race against the whole calendar, as the site does, not only the rounds created', () => {
    // Elena beat Fabio in the only game created so far. On that game alone her objective shows as 0
    // and she is a point above it; on her three games of the calendar it shows as 1 and her pace as
    // 1½: half a point above, which is what the race table of the site says
    const games: HistoryGame[] = [{ round: '1', white: 'elena', black: 'fabio', url: url('pppppppp') }];
    const states = { pppppppp: finished('pppppppp', 'white') };
    const schedule = [{ round: '2', white: 'elena', black: 'anna' }, { round: '3', white: 'bruno', black: 'elena' }];
    const elo = tournamentElo([pastSeason(2)], players.map((p) => p.handle), games, states);
    const gapOn = (calendar: HistoryGame[]) => pillsburyRace(players, elo, calendar, games, states).rows.find((r) => r.handle === 'elena')!.gap;
    expect(gapOn(games)).toBe(1);
    expect(gapOn(withScheduledGames(games, schedule))).toBe(0.5);
    const mid = buildBulletin({ round: '1', games, states, history: games, config: { ...config, schedule }, expiryDays: 2, now: NOW, random: first, seasons: [pastSeason(2)] });
    expect(mid.text).toContain('🏅 *Trofeo Pillsbury* (punti oltre le attese): Elena +½');
  });

  it('writes a result decided by the organizer as such, without moves', () => {
    const games: HistoryGame[] = [
      { round: '6', white: 'anna', black: 'bruno', url: url('iiiiiiii'), decision: { result: '0-1', at: NOW } },
      { round: '6', white: 'carla', black: 'dario', url: url('jjjjjjjj'), decision: { result: '0-0', at: NOW } },
      { round: '6', white: 'elena', black: 'fabio', url: url('kkkkkkkk'), decision: { result: '½-½', at: NOW } },
    ];
    const view = applyWithdrawals(games, []);
    // Lichess still says the first one goes on: the decision wins
    const states = { iiiiiiii: { id: 'iiiiiiii', status: 'started', moves: 'e4 e5' } as LichessExportGame };
    const b = buildBulletin({ round: '6', games: view, states, history: view, config, expiryDays: 2, now: NOW, random: first });
    expect(b.text).toContain("1. *Anna* – *Bruno* *(0-1)*\n   ⚖️ deciso dall'organizzatore");
    expect(b.text).toContain("2. *Carla* – *Dario* *(0-0)*\n   ⚖️ deciso dall'organizzatore");
    expect(b.text).toContain("3. *Elena* – *Fabio* *(½-½)*\n   ⚖️ deciso dall'organizzatore");
    expect(b.isComplete).toBe(true);
    expect(b.text).toContain('🥇 In testa Bruno con 1 punto.\nSeguono Elena e Fabio a ½.');
  });

  it('computes the pending deadline only from pending games, not already finished ones', () => {
    // Finished game was created 1.5 days ago (would expire in 12h); pending game was recreated now (expires in 2d)
    const games: HistoryGame[] = [
      { round: '4', white: 'anna', black: 'bruno', url: url('aaaaaaaa'), createdAt: NOW - 36 * 3600e3, lichess: finished('aaaaaaaa', 'white') },
      { round: '4', white: 'carla', black: 'dario', url: url('bbbbbbbb'), createdAt: NOW },
    ];
    const b = buildBulletin({ round: '4', games, states: {}, history: games, config, expiryDays: 2, now: NOW, random: first });
    // NOW is Thursday 5/11 12:00 UTC (13:00 Rome): +2 days is Saturday 7/11 at 13:00, not Friday 6/11
    expect(b.text).toMatch(/⏳ \*Da accettare entro sabato 0?7\/11 alle 13:00:\* Carla–Dario/);
  });

  it('keeps the round open on void games and counts them in the summary', () => {
    const games: HistoryGame[] = [
      { round: '4', white: 'anna', black: 'bruno', url: url('aaaaaaaa') },
      { round: '4', white: 'carla', black: 'dario', url: url('bbbbbbbb') },
    ];
    const states: Record<string, LichessExportGame> = {
      aaaaaaaa: finished('aaaaaaaa', 'white'),
      bbbbbbbb: { id: 'bbbbbbbb', status: 'aborted' },
    };
    const b = buildBulletin({ round: '4', games, states, history: games, config, expiryDays: 2, now: NOW, random: first });
    expect(b.isComplete).toBe(false);
    expect(b.text).toContain('1 finita · 1 annullata');
    expect(b.text).toContain('🚫 *Carla* – *Dario*: partita annullata');
    expect(b.text).not.toContain('Da accettare');
  });

  it('handles edge cases: empty round, missing URL, all 0-0 with later games, season end with fair-play ban, closing and no link', () => {
    // Empty round
    const empty = buildBulletin({ round: '1', games: [], states: {}, history: [], config, expiryDays: 2, now: NOW, random: first });
    expect(empty.isComplete).toBe(false);
    expect(empty.text).toContain('📊 *Aggiornamento Turno 1*');

    // Pending game without a Lichess URL does not log "undefined" in details
    const unlinked: HistoryGame[] = [{ round: '1', white: 'anna', black: 'bruno', url: '' }];
    expect(buildBulletin({ round: '1', games: unlinked, states: {}, history: unlinked, config, expiryDays: 2, now: NOW, random: first }).details[0]).toContain('senza link');

    // All 0-0 round with a later round's finished game: no orphan laterNote when nobody has points
    const r1: HistoryGame[] = [{ round: '1', white: 'anna', black: 'bruno', url: url('aaaaaaaa'), decision: { result: '0-0', at: NOW } }];
    const r2: HistoryGame[] = [{ round: '2', white: 'carla', black: 'dario', url: url('bbbbbbbb'), decision: { result: '0-0', at: NOW } }];
    const view = applyWithdrawals([...r1, ...r2], []);
    const zero = buildBulletin({ round: '1', games: view.slice(0, 1), states: {}, history: view, config, expiryDays: 2, now: NOW, random: first });
    expect(zero.isComplete).toBe(true);
    expect(zero.text).not.toContain('Turno 2');

    // Season end with fair-play ban disqualifying the top scorer: Scudetto goes to the next contender, no chasers line
    const schedule = [{ round: '1', white: 'anna', black: 'bruno' }, { round: '1', white: 'carla', black: 'dario' }];
    const finalGames: HistoryGame[] = [
      { round: '1', white: 'anna', black: 'bruno', url: url('cccccccc') },
      { round: '1', white: 'carla', black: 'dario', url: url('dddddddd') },
    ];
    const finalStates: Record<string, LichessExportGame> = {
      cccccccc: { id: 'cccccccc', status: 'cheat', winner: 'black' }, // anna cheated -> banned
      dddddddd: finished('dddddddd', 'white'), // carla wins
    };
    const bannedCfg: AppConfig = {
      ...config,
      schedule,
      tournament: { title: 'T', season: 'S', description: '', masterName: 'Capablanca', fairPlayAwardsBan: true },
      statusPhrases: { ...config.statusPhrases, closing: ['Alla prossima!'], infoLine: undefined },
    };
    const seasonEnd = buildBulletin({ round: '1', games: finalGames, states: finalStates, history: finalGames, config: bannedCfg, expiryDays: 2, now: NOW, random: first });
    expect(seasonEnd.isComplete).toBe(true);
    expect(seasonEnd.text).toContain('🏆 *Scudetto Capablanca* a Bruno e Carla, a pari merito con 1 punto');
    expect(seasonEnd.text).not.toContain('Segue');
    expect(seasonEnd.text).not.toContain('Seguono');
    expect(seasonEnd.text).toMatch(/Alla prossima!$/);
  });
});
