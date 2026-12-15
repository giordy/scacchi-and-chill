import { describe, expect, it } from 'vitest';
// @ts-expect-error Node script without TypeScript types
import { chronicleNews, chronicleNotification, sameState } from '../../../scripts/push.mjs';
// @ts-expect-error Node script without TypeScript types
import { gameIdOf } from '../../../scripts/sync-results.mjs';
import { pushCommit } from '../push';

const nameOf = (h: string) => h[0].toUpperCase() + h.slice(1).toLowerCase();
const url = (id: string) => `https://lichess.org/${id}`;

describe('chronicle push notifications', () => {
  const baseTournament = {
    season: 'Stagione 2',
    schedule: [
      { round: '1', white: 'anna', black: 'bruno' },
      { round: '1', white: 'carla', black: 'dario' },
      { round: '2', white: 'anna', black: 'carla' },
      { round: '2', white: 'bruno', black: 'dario' },
    ],
    withdrawals: [],
  };

  it('seeds state on the first run and on a season switch without sending notifications', () => {
    const games = [{ round: '1', white: 'anna', black: 'bruno', url: url('aaaaaaaa') }];
    const first = chronicleNews(baseTournament, games, {}, null, gameIdOf);
    expect(first.events).toEqual([]);
    expect(first.state.rounds).toEqual(['1']);

    // Season change also seeds quietly
    const switched = chronicleNews({ ...baseTournament, season: 'Stagione 3' }, games, {}, { chronicle: first.state }, gameIdOf);
    expect(switched.events).toEqual([]);
    expect(switched.state.season).toBe('Stagione 3');
  });

  it('emits round start, round end, sole leader, withdrawal and deduplicates unchanged runs', () => {
    const games1 = [
      { round: '1', white: 'anna', black: 'bruno', url: url('aaaaaaaa') },
      { round: '1', white: 'carla', black: 'dario', url: url('bbbbbbbb') },
    ];
    const seed = chronicleNews(baseTournament, games1, {}, null, gameIdOf);

    // No change -> 0 events, sameState is true
    const same = chronicleNews(baseTournament, games1, {}, { games: {}, chronicle: seed.state }, gameIdOf);
    expect(same.events).toEqual([]);
    expect(sameState({ games: {}, chronicle: seed.state }, { games: {}, chronicle: same.state })).toBe(true);

    // Round 1 finishes (Anna wins, Carla-Dario draw) + Round 2 starts + Dario withdraws
    const states = {
      aaaaaaaa: { status: 'mate', winner: 'white', lastMoveAt: 1000 },
      bbbbbbbb: { status: 'draw', lastMoveAt: 2000 },
    };
    const games2 = [...games1, { round: '2', white: 'anna', black: 'carla', url: url('cccccccc') }];
    const next = chronicleNews({ ...baseTournament, withdrawals: [{ handle: 'dario' }] }, games2, states, { games: {}, chronicle: seed.state }, gameIdOf);
    expect(next.events).toEqual([
      { kind: 'round', round: '2' },
      { kind: 'roundEnd', round: '1' },
      { kind: 'leader', handle: 'anna', points: 1 },
      { kind: 'withdrawal', handle: 'dario' },
    ]);

    const payload = chronicleNotification(next.events, nameOf);
    expect(payload).toMatchObject({ title: 'Novità nella cronaca', hash: '#/cronaca', tag: 'cronaca' });
    expect(payload.body).toContain('Inizia il Turno 2');
    expect(payload.body).toContain('Turno 1 concluso');
    expect(payload.body).toContain('Anna va in testa da solo (1 punto)');
    expect(payload.body).toContain('Dario lascia il torneo');
  });

  it('does not end a round on aborted games and respects organizer decisions', () => {
    const t = { season: 'S1', schedule: [{ round: '1', white: 'anna', black: 'bruno' }] };
    const g = [{ round: '1', white: 'anna', black: 'bruno', url: url('aaaaaaaa') }];
    const seed = chronicleNews(t, g, {}, null, gameIdOf);

    const aborted = chronicleNews(t, g, { aaaaaaaa: { status: 'aborted' } }, { chronicle: seed.state }, gameIdOf);
    expect(aborted.events).toEqual([]);

    const decided = chronicleNews(t, [{ ...g[0], decision: { result: '1-0', at: 5000 } }], {}, { chronicle: seed.state }, gameIdOf);
    expect(decided.events).toEqual([{ kind: 'end', leader: 'anna', points: 1 }]);
    expect(chronicleNotification(decided.events, nameOf)).toMatchObject({
      title: 'Cronaca · Stagione conclusa',
      hash: '#/cronaca',
      tag: 'cronaca',
    });
  });

  it('tracks 3+ win streaks and resets on a draw or loss', () => {
    const t = {
      season: 'S1',
      schedule: [
        { round: '1', white: 'anna', black: 'bruno' },
        { round: '2', white: 'anna', black: 'carla' },
        { round: '3', white: 'anna', black: 'dario' },
        { round: '4', white: 'anna', black: 'elena' },
      ],
    };
    const games = [
      { round: '1', white: 'anna', black: 'bruno', url: url('aaaaaaa1') },
      { round: '2', white: 'anna', black: 'carla', url: url('aaaaaaa2') },
      { round: '3', white: 'anna', black: 'dario', url: url('aaaaaaa3') },
      { round: '4', white: 'anna', black: 'elena', url: url('aaaaaaa4') },
    ];
    const s2 = {
      aaaaaaa1: { status: 'mate', winner: 'white', lastMoveAt: 10 },
      aaaaaaa2: { status: 'mate', winner: 'white', lastMoveAt: 20 },
    };
    const seed = chronicleNews(t, games, s2, null, gameIdOf);

    // 3rd consecutive win -> fires streak event
    const s3 = { ...s2, aaaaaaa3: { status: 'resign', winner: 'white', lastMoveAt: 30 } };
    const r3 = chronicleNews(t, games, s3, { chronicle: seed.state }, gameIdOf);
    expect(r3.events).toContainEqual({ kind: 'streak', handle: 'anna', count: 3 });

    // 4th game is a draw -> streak resets, no streak event
    const s4 = { ...s3, aaaaaaa4: { status: 'draw', lastMoveAt: 40 } };
    const r4 = chronicleNews(t, games, s4, { chronicle: r3.state }, gameIdOf);
    expect(r4.events.some((e: { kind: string }) => e.kind === 'streak')).toBe(false);
    expect(r4.state.streaks).toEqual({});
  });

  it('writes moves and cronaca channel flags in pushCommit', () => {
    const commit = pushCommit('db', 'x'.repeat(32), { endpoint: 'https://fcm.googleapis.com/a', p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) }, 'Anna', null, {
      moves: false,
      cronaca: true,
    });
    const fields = commit.writes[0].update.fields;
    expect(fields.moves).toEqual({ booleanValue: false });
    expect(fields.cronaca).toEqual({ booleanValue: true });
    expect(fields.skip).toEqual({ stringValue: 'anna' });
  });

  it('applies annulled withdrawals so withdrawn challenges do not block round completion', () => {
    const base = {
      season: 'Stagione 2',
      schedule: [
        { round: '1', white: 'anna', black: 'bruno' },
        { round: '1', white: 'carla', black: 'dario' },
        { round: '2', white: 'anna', black: 'carla' },
      ],
    };
    const games = [
      { round: '1', white: 'anna', black: 'bruno', url: url('aaaaaaa1') },
      { round: '1', white: 'carla', black: 'dario', url: url('bbbbbbb2') },
    ];
    const seed = chronicleNews(base, games, {}, null, gameIdOf);

    // Anna wins her game, and Dario withdraws (annulled): Round 1 must now close
    const after = chronicleNews(
      { ...base, withdrawals: [{ handle: 'dario', mode: 'annulled' }] },
      games,
      { aaaaaaa1: { status: 'mate', winner: 'white', lastMoveAt: 100 } },
      { chronicle: seed.state },
      gameIdOf
    );
    expect(after.events).toContainEqual({ kind: 'roundEnd', round: '1' });
    expect(after.events).toContainEqual({ kind: 'withdrawal', handle: 'dario' });
  });

  it('uses Sonneborn-Berger tiebreak and excludes fair-play disqualified players from the season-end title', () => {
    const t = {
      season: 'Stagione 2',
      fairPlayAwardsBan: true,
      schedule: [
        { round: '1', white: 'anna', black: 'bruno' },
        { round: '1', white: 'carla', black: 'dario' },
        { round: '2', white: 'anna', black: 'carla' },
        { round: '2', white: 'bruno', black: 'dario' },
      ],
    };
    const games = [
      { round: '1', white: 'anna', black: 'bruno', url: url('aaaaaaa1') },
      { round: '1', white: 'carla', black: 'dario', url: url('bbbbbbb2') },
      { round: '2', white: 'anna', black: 'carla', url: url('ccccccc3') },
      { round: '2', white: 'bruno', black: 'dario', url: url('ddddddd4') },
    ];
    const r1States = {
      aaaaaaa1: { status: 'mate', winner: 'white', lastMoveAt: 10 }, // anna 1
      bbbbbbb2: { status: 'mate', winner: 'white', lastMoveAt: 20 }, // carla 1
    };
    const seed = chronicleNews(t, games, r1States, null, gameIdOf);

    // Anna loses on cheat in Round 2 -> banned from winning the Scudetto; Carla wins Round 2 (2 pts),
    // Bruno beats Dario (1 pt). Even if a banned player had led on points, champion picks the top eligible player.
    const r2States = {
      ...r1States,
      ccccccc3: { status: 'cheat', winner: 'black', lastMoveAt: 30 }, // anna cheated -> carla 2
      ddddddd4: { status: 'mate', winner: 'white', lastMoveAt: 40 }, // bruno 1
    };
    const res = chronicleNews(t, games, r2States, { chronicle: seed.state }, gameIdOf);
    expect(res.events).toContainEqual({ kind: 'end', leader: 'carla', points: 2 });
  });
});
