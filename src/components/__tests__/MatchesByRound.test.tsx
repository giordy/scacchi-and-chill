import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MatchesByRound } from '../MatchesByRound';
import { GameReplay } from '../GameReplay';
import { buildLaunchMessage } from '../../tabs/rounds/LaunchMessage';
import { defaultConfig } from '../../lib/config';
import { summitKey } from '../../lib/summit';
import { HistoryGame } from '../../types';

const games: HistoryGame[] = [
  { round: '1', white: 'anna', black: 'Bruno', url: 'https://lichess.org/aaaaaaaa', lichess: { id: 'aaaaaaaa', status: 'mate', winner: 'white', moves: 'e4 e5' } },
  { round: '1', white: 'carla', black: 'dario', url: '' }, // planned, no link yet
];
const nameOf = (h: string) => h[0].toUpperCase() + h.slice(1).toLowerCase();

describe('MatchesByRound', () => {
  it('shows a result decided by the organizer, 0-0 included, over what Lichess says', () => {
    const decided: HistoryGame[] = [
      { round: '1', white: 'anna', black: 'bruno', url: 'https://lichess.org/aaaaaaaa', lichess: { id: 'aaaaaaaa', status: 'doubleLoss', lastMoveAt: 1 } },
      { round: '1', white: 'carla', black: 'dario', url: 'https://lichess.org/bbbbbbbb', lichess: { id: 'bbbbbbbb', status: 'decided', lastMoveAt: 1 } },
    ];
    const live = { aaaaaaaa: { id: 'aaaaaaaa', status: 'started' } as any };
    const html = renderToStaticMarkup(<MatchesByRound games={decided} gameStates={live} nameOf={nameOf} />);
    expect(html).toContain('0 – 0');
    expect(html).toContain('½ – ½');
    expect(html.match(/Deciso dall&#x27;organizzatore/g)).toHaveLength(2);
    expect(html).not.toContain('In corso');
  });

  it('says until when the round in progress goes on, only with the Turni con scadenza', () => {
    const open: HistoryGame[] = [
      { round: '1', white: 'anna', black: 'bruno', url: 'https://lichess.org/aaaaaaaa', lichess: { id: 'aaaaaaaa', status: 'mate', winner: 'white' } },
      { round: '2', white: 'carla', black: 'dario', url: 'https://lichess.org/bbbbbbbb', lichess: { id: 'bbbbbbbb', status: 'started' } },
    ];
    const end = Date.UTC(2026, 11, 7, 23); // the end of Monday 7 December in Italy
    const now = Date.UTC(2026, 11, 4, 12);
    const html = (roundEndOf?: (r: string) => number | undefined, at = now) =>
      renderToStaticMarkup(<MatchesByRound games={open} gameStates={{}} nameOf={nameOf} roundEndOf={roundEndOf} now={at} />);
    expect(html((r) => (r === '2' ? end : undefined))).toContain('Fino a lunedì 7 dicembre');
    expect(html((r) => (r === '2' ? end : undefined))).not.toContain('mancano');
    expect(html((r) => (r === '2' ? end : undefined), end + 1)).toContain('Si è chiuso lunedì 7 dicembre: le partite in corso continuano');
    expect(html()).not.toContain('round-group-deadline');
    // only the current round: the played one says nothing, even with an end
    expect(html((r) => (r === '1' ? end : undefined))).not.toContain('round-group-deadline');
  });

  it('links every player name to their profile, played or planned games alike', () => {
    const html = renderToStaticMarkup(<MatchesByRound games={games} gameStates={{}} nameOf={nameOf} />);
    const links = [...html.matchAll(/<a href="([^"]+)" class="player-name player-page-link">([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]);
    expect(links).toEqual([
      ['#/giocatore/anna', 'Anna'],
      ['#/giocatore/Bruno', 'Bruno'],
      ['#/giocatore/carla', 'Carla'],
      ['#/giocatore/dario', 'Dario'],
    ]);
  });

  it('keeps the winner highlighted', () => {
    const html = renderToStaticMarkup(<MatchesByRound games={games} gameStates={{}} nameOf={nameOf} />);
    expect(html).toMatch(/<div class="player-row is-winner">.*?#\/giocatore\/anna/);
  });

  it('marks the games with moves not seen, also in the summary of a closed round', () => {
    const html = renderToStaticMarkup(<MatchesByRound games={games} gameStates={{}} nameOf={nameOf} moved={new Set(['aaaaaaaa'])} />);
    expect(html).toContain('match-card has-new-moves');
    expect(html).toContain('Appena conclusa');
    expect(html).toContain('1 con mosse nuove');
    const none = renderToStaticMarkup(<MatchesByRound games={games} gameStates={{}} nameOf={nameOf} />);
    expect(none).not.toContain('has-new-moves');
    expect(none).not.toContain('con mosse nuove');
  });

  it('orders the current round by what there is to see: new moves, ongoing, to play, finished', () => {
    const round: HistoryGame[] = [
      { round: '1', white: 'anna', black: 'bruno', url: 'https://lichess.org/aaaaaaaa', lichess: { id: 'aaaaaaaa', status: 'mate', winner: 'white', moves: 'e4 e5' } },
      { round: '1', white: 'carla', black: 'dario', url: '' },
      { round: '1', white: 'elena', black: 'fabio', url: 'https://lichess.org/cccccccc', lichess: { id: 'cccccccc', status: 'started', moves: 'e4' } },
      { round: '1', white: 'gino', black: 'hilda', url: 'https://lichess.org/dddddddd', lichess: { id: 'dddddddd', status: 'resign', winner: 'black', moves: 'd4 d5' } },
      { round: '2', white: 'anna', black: 'carla', url: '' },
    ];
    const whites = (html: string) => [...html.matchAll(/<article.*?player-page-link">([^<]+)</g)].map((m) => m[1]);
    const html = renderToStaticMarkup(<MatchesByRound games={round} gameStates={{}} nameOf={nameOf} moved={new Set(['dddddddd'])} />);
    expect(whites(html).slice(0, 4)).toEqual(['Gino', 'Elena', 'Carla', 'Anna']);
  });

  it('offers the key moments of an analysed finished game, and of no other', () => {
    const analysis = { v: 3, id: 'aaaaaaaa', curve: [50, 60], turns: [], best: [{ ply: 1, color: 'white' as const, san: 'e4', uci: 'e2e4', fen: 'x', after: 60, gap: 10 }], swings: 0 };
    const finishedState = { id: 'aaaaaaaa', status: 'mate', winner: 'white' as const, moves: 'e4 e5', lastFen: '8/8/8/8/8/8/8/K6k w - - 0 1' };
    const card = (g: HistoryGame) => renderToStaticMarkup(<MatchesByRound games={[g]} gameStates={{}} nameOf={nameOf} />);
    const base: HistoryGame = { round: '1', white: 'anna', black: 'bruno', url: 'https://lichess.org/aaaaaaaa', lichess: finishedState };
    expect(card({ ...base, analysis })).toContain('Momenti chiave');
    // not analysed yet, an analysis of another link, a game still going, a result decided by the organizer
    expect(card(base)).not.toContain('Momenti chiave');
    expect(card({ ...base, analysis: { ...analysis, id: 'zzzzzzzz' } })).not.toContain('Momenti chiave');
    expect(card({ ...base, lichess: { ...finishedState, status: 'started', winner: undefined }, analysis })).not.toContain('Momenti chiave');
    expect(card({ ...base, analysis, decision: { result: '0-1', at: 1 } })).not.toContain('Momenti chiave');
    // the small board of the card has no files and ranks
    expect(card({ ...base, analysis })).not.toContain('mb-coords');
  });

  it('shows the key moments greyed, explained with a tap, while the analysis of a finished game is on its way', () => {
    const moves = 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Nb8';
    const state = { id: 'aaaaaaaa', status: 'resign', winner: 'white' as const, moves, lastFen: '8/8/8/8/8/8/8/K6k w - - 0 1' };
    const base: HistoryGame = { round: '1', white: 'anna', black: 'bruno', url: 'https://lichess.org/aaaaaaaa', lichess: state };
    const card = (g: HistoryGame) => renderToStaticMarkup(<MatchesByRound games={[g]} gameStates={{}} nameOf={nameOf} />);
    const html = card(base);
    expect(html).toContain('match-moments is-pending');
    expect(html).toContain('L&#x27;analisi è in preparazione: di solito arriva entro un quarto d&#x27;ora dalla fine della partita.');
    // once analysed: the real button, no more greyed one
    const done = card({ ...base, analysis: { v: 5, id: 'aaaaaaaa', curve: [50, 60], turns: [], best: [], chances: [], phases: { middle: 1 } } });
    expect(done).toContain('class="match-action match-moments"');
    expect(done).not.toContain('is-pending');
    // a game the analysis leaves out, or could not analyse: no button at all
    expect(card({ ...base, lichess: { ...state, moves: 'e4 e5' } })).not.toContain('match-moments');
    expect(card({ ...base, analysis: { v: 5, id: 'aaaaaaaa', skipped: 'engine' } })).not.toContain('match-moments');
  });

  it('says in the replay that the key moments are on their way', async () => {
    const { GameReplay } = await import('../GameReplay');
    const html = renderToStaticMarkup(<GameReplay url="https://lichess.org/aaaaaaaa" title="Anna – Bruno" onClose={() => {}} pending />);
    expect(html).toContain('I momenti chiave sono in preparazione');
    expect(renderToStaticMarkup(<GameReplay url="https://lichess.org/aaaaaaaa" title="Anna – Bruno" onClose={() => {}} />)).not.toContain('in preparazione');
  });

  it("puts each player's score on their own row, and none while the game is not over", () => {
    const html = renderToStaticMarkup(<MatchesByRound games={games} gameStates={{}} nameOf={nameOf} />);
    expect(html).toMatch(/giocatore\/anna".*?class="match-score"[^>]*>1<.*?giocatore\/Bruno".*?class="match-score"[^>]*>0</);
    expect(html).toContain('Risultato 1 – 0');
    // the planned game: no score, its state in words, no link to Lichess yet
    expect(html.match(/match-score/g)).toHaveLength(2);
    expect(html).toContain("In programma · link in arrivo all&#x27;inizio del turno");
    expect(html.match(/match-lichess/g)).toHaveLength(1);
  });

  it('shows the places of a summit by the names, with the explanation on a tap', () => {
    const summits = new Map([[summitKey(games[0]), { white: 2, black: 1 }]]);
    const html = renderToStaticMarkup(<MatchesByRound games={games} gameStates={{}} nameOf={nameOf} summits={summits} />);
    expect(html).toMatch(/giocatore\/anna".*?match-rank.*?2°.*?giocatore\/Bruno".*?match-rank.*?1°/);
    expect(html).toContain('Scontro al vertice: 1° contro 2° in classifica a inizio turno.');
  });

  it('links the opening family to Lichess studies, with the full name on hover', () => {
    const named: HistoryGame = { ...games[0], lichess: { ...games[0].lichess!, opening: { name: "Italian Game: Two Knights Defense" } } as any };
    const html = renderToStaticMarkup(<MatchesByRound games={[named]} gameStates={{}} nameOf={nameOf} />);
    expect(html).toContain(
      '<a href="https://lichess.org/study/search?q=Italian+Game&amp;order=popular" target="_blank" rel="noopener noreferrer" class="opening-study-link" title="Italian Game: Two Knights Defense — studi su Lichess">Italian Game</a>'
    );
  });

  it('links the opening family to Lichess studies in the replay dialog', () => {
    const html = renderToStaticMarkup(
      <GameReplay url="https://lichess.org/aaaaaaaa" title="Anna – Bruno" subtitle="Turno 1" opening="Caro-Kann Defense: Advance Variation" onClose={() => {}} />
    );
    expect(html).toContain('Turno 1 · <a href="https://lichess.org/study/search?q=Caro-Kann+Defense&amp;order=popular"');
    expect(html).toContain('title="Caro-Kann Defense: Advance Variation — studi su Lichess">Caro-Kann Defense</a>');
    // Not shown while the game is ongoing
    const live = renderToStaticMarkup(
      <GameReplay url="https://lichess.org/aaaaaaaa" title="Anna – Bruno" subtitle="Turno 1" opening="Caro-Kann Defense" ongoing onClose={() => {}} />
    );
    expect(live).not.toContain('Caro-Kann Defense');
  });

  it('shows a prominent Accept Challenge button for open challenges and hides broken links when expired or void', () => {
    const NOW = Date.UTC(2026, 10, 5, 12);
    const DAY = 86400e3;
    const waiting: HistoryGame = { round: '2', white: 'anna', black: 'bruno', url: 'https://lichess.org/wwwwwwww', createdAt: NOW };
    const noTimestamp: HistoryGame = { round: '2', white: 'carla', black: 'dario', url: 'https://lichess.org/nnnnnnnn' };
    const expired: HistoryGame = { round: '2', white: 'elena', black: 'fabio', url: 'https://lichess.org/eeeeeeee', createdAt: NOW - 3 * DAY };
    const voided: HistoryGame = { round: '2', white: 'giulia', black: 'luca', url: 'https://lichess.org/vvvvvvvv', createdAt: NOW, lichess: { id: 'vvvvvvvv', status: 'aborted' } };

    const htmlWaiting = renderToStaticMarkup(<MatchesByRound games={[waiting]} gameStates={{}} nameOf={nameOf} expiryDays={2} now={NOW} />);
    expect(htmlWaiting).toContain('match-accept');
    expect(htmlWaiting).toContain('Accetta sfida');
    expect(htmlWaiting).toContain('https://lichess.org/wwwwwwww');
    expect(htmlWaiting).toMatch(/Da accettare entro sabato 0?7\/11 alle 13:00/);
    expect(htmlWaiting).toContain('is-waiting');
    expect(htmlWaiting).not.toContain('match-lichess');

    const htmlNoTs = renderToStaticMarkup(<MatchesByRound games={[noTimestamp]} gameStates={{}} nameOf={nameOf} expiryDays={2} now={NOW} />);
    expect(htmlNoTs).toContain('Sfida pronta');
    expect(htmlNoTs).toContain('Accetta sfida');
    expect(htmlNoTs).not.toContain('Da accettare entro');

    const htmlExpired = renderToStaticMarkup(<MatchesByRound games={[expired]} gameStates={{}} nameOf={nameOf} expiryDays={2} now={NOW} />);
    expect(htmlExpired).toContain('Link scaduto · nuovo link in arrivo');
    expect(htmlExpired).not.toContain('match-accept');
    expect(htmlExpired).not.toContain('https://lichess.org/eeeeeeee');

    const htmlVoided = renderToStaticMarkup(<MatchesByRound games={[voided]} gameStates={{}} nameOf={nameOf} expiryDays={2} now={NOW} />);
    expect(htmlVoided).toContain('Partita annullata · nuovo link in arrivo');
    expect(htmlVoided).not.toContain('match-accept');
    expect(htmlVoided).not.toContain('https://lichess.org/vvvvvvvv');

    // Organizer extended challenge expiry beyond the site default (e.g. 5 days instead of 2)
    const extended: HistoryGame = { round: '2', white: 'anna', black: 'bruno', url: 'https://lichess.org/xxxxxxxx', createdAt: NOW - 3 * DAY, expiresAt: NOW + 2 * DAY };
    const htmlExtended = renderToStaticMarkup(<MatchesByRound games={[extended]} gameStates={{}} nameOf={nameOf} expiryDays={2} now={NOW} />);
    expect(htmlExtended).toContain('match-accept');
    expect(htmlExtended).toContain('https://lichess.org/xxxxxxxx');
    expect(htmlExtended).not.toContain('Link scaduto');
  });
});

describe('buildLaunchMessage', () => {
  const NOW = Date.UTC(2026, 10, 5, 12);
  const settings = { token: '', days: 2, expiry: 2, rated: true, rules: { noRematch: true, noGiveTime: true, noClaimWin: false, noEarlyDraw: true } };

  it('lists compact pairings and a single link to #/partite without Lichess URLs', () => {
    const text = buildLaunchMessage({
      round: '5',
      matches: [
        { white: 'anna', black: 'bruno', url: 'https://lichess.org/aaaaaaaa', scheduled: true, game: { round: '5', white: 'anna', black: 'bruno', url: 'https://lichess.org/aaaaaaaa', createdAt: NOW } },
        { white: 'carla', black: 'dario', url: 'https://lichess.org/bbbbbbbb', scheduled: true, game: { round: '5', white: 'carla', black: 'dario', url: 'https://lichess.org/bbbbbbbb', createdAt: NOW } },
        { white: 'elena', black: 'fabio', url: '', scheduled: true }, // not yet created: excluded
      ],
      byes: ['Giulia'],
      config: defaultConfig,
      settings,
      templates: defaultConfig.messageTemplates,
      nameOf,
      matchesUrl: 'https://example.org/#/partite',
      roundEnd: Date.UTC(2026, 10, 15, 22),
      carryOver: [{ round: '4', white: 'elena', black: 'fabio', url: 'https://lichess.org/cccccccc' }],
      now: NOW,
    });
    expect(text).toContain('⚔️ *Turno 5: accoppiamenti*');
    expect(text).toContain('1️⃣ *Anna* ⚪ vs *Bruno* ⚫\n2️⃣ *Carla* ⚪ vs *Dario* ⚫');
    expect(text).not.toContain('3️⃣');
    expect(text).not.toContain('https://lichess.org/');
    expect(text).toContain('🏖️ Riposa in questo turno: *Giulia*');
    expect(text).toContain('👉 https://example.org/#/partite');
    // The link to #/partite stays right below the pairings, before round-end and carry-over updates
    expect(text.indexOf('👉 https://example.org/#/partite')).toBeLessThan(text.indexOf('Il turno si chiude'));
    expect(text.indexOf('Il turno si chiude')).toBeLessThan(text.indexOf('Continuano dai turni precedenti'));
  });

  it('drops the empty arrow line when no site URL or infoLink is available', () => {
    const cfg = { ...defaultConfig, statusPhrases: { ...defaultConfig.statusPhrases, infoLink: undefined } };
    const text = buildLaunchMessage({
      round: '1',
      matches: [{ white: 'anna', black: 'bruno', url: 'https://lichess.org/aaaaaaaa', scheduled: true, game: { round: '1', white: 'anna', black: 'bruno', url: 'https://lichess.org/aaaaaaaa', createdAt: NOW } }],
      byes: [],
      config: cfg,
      settings,
      templates: cfg.messageTemplates,
      nameOf,
      matchesUrl: '',
      now: NOW,
    });
    expect(text).not.toContain('👉');
    expect(text).not.toContain('Riposa');
  });
});
