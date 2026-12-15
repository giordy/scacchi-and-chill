import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error Node script without TypeScript types
import { flaggedAccountsNotification, flaggedAccountsOf } from '../../../scripts/push.mjs';
// @ts-expect-error Node script without TypeScript types
import { fetchLichessUsers } from '../../../scripts/sync-results.mjs';
import { adminAlerts, alertsBadge } from '../adminAlerts';
import { baselineShift, EngineMatchGame, MIN_BASELINE_CHOICES } from '../engineMatch';
import { openFlaggedAccounts } from '../fairPlay';

const nameOf = (h: string) => h[0].toUpperCase() + h.slice(1).toLowerCase();

// Build a synthetic encoded move string where White has `choices` real-choice positions from move 11
// onward, matching Stockfish's first choice `hits` times.
function movesWith(choices: number, hits: number): string {
  const tokens: string[] = [];
  // 10 opening moves (20 plies) skipped by fromMove = 11
  for (let i = 0; i < 20; i++) tokens.push('e4/e4/p/10/0');
  for (let i = 0; i < choices; i++) {
    const hit = i < hits;
    tokens.push(hit ? 'Nf3/Nf3/tpc/0/0' : 'Nc3/Nf3/pc/30/3'); // White ply
    tokens.push('Nc6/Nc6/p/10/0'); // Black ply
  }
  return tokens.join(' ');
}

const makeGame = (id: string, season: string, at: number, choices: number, hits: number, finished = true): EngineMatchGame => ({
  id,
  season,
  at,
  status: 'mate',
  winner: 'white',
  white: 'anna',
  black: 'bruno',
  finished,
  m: movesWith(choices, hits),
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('automated Lichess account-status check', () => {
  it('flags tosViolation and disabled accounts, skips normal and withdrawn players', () => {
    const users = [
      { id: 'anna', username: 'Anna' },
      { id: 'bruno', username: 'Bruno', tosViolation: true },
      { id: 'carla', username: 'Carla', disabled: true },
      { id: 'dario', username: 'Dario', tosViolation: true, disabled: true },
      { id: 'elena', username: 'Elena', tosViolation: true }, // withdrawn
    ];
    const flagged = flaggedAccountsOf(users, [{ handle: 'elena' }]);
    expect(flagged).toEqual([
      { handle: 'bruno', tosViolation: true, disabled: false, key: 'account|bruno|tos' },
      { handle: 'carla', tosViolation: false, disabled: true, key: 'account|carla|closed' },
      { handle: 'dario', tosViolation: true, disabled: true, key: 'account|dario|tosclosed' },
    ]);

    const payload = flaggedAccountsNotification(flagged, nameOf);
    expect(payload).toMatchObject({
      title: 'Fair play: 3 account segnalati da Lichess',
      hash: '#admin',
      tag: 'fairplay',
    });
    expect(payload.body).toContain('Bruno (violazione regole Lichess)');
    expect(payload.body).toContain('Carla (account chiuso)');
    expect(payload.body).toContain('Dario (violazione regole Lichess, account chiuso)');
  });

  it('handles Lichess API errors and rate limits safely without throwing', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    expect(await fetchLichessUsers([])).toEqual([]);
    expect(spy).not.toHaveBeenCalled();

    spy.mockResolvedValueOnce(new Response('rate limited', { status: 429 }));
    expect(await fetchLichessUsers(['anna'])).toBeNull();

    spy.mockRejectedValueOnce(new Error('network down'));
    expect(await fetchLichessUsers(['anna'])).toBeNull();

    spy.mockResolvedValueOnce(new Response(JSON.stringify([{ id: 'anna', tosViolation: true }]), { status: 200 }));
    expect(await fetchLichessUsers(['Anna', 'anna'])).toEqual([{ id: 'anna', tosViolation: true }]);
  });

  it('surfaces active flagged accounts as an urgent organizer alert and hides withdrawn ones', () => {
    const flagged = [
      { handle: 'bruno', tosViolation: true, disabled: false },
      { handle: 'elena', tosViolation: false, disabled: true },
    ];
    expect(openFlaggedAccounts(flagged, [{ handle: 'elena' }])).toEqual([{ handle: 'bruno', tosViolation: true, disabled: false }]);

    const alerts = adminAlerts({
      schedule: [],
      history: [],
      gameStates: {},
      expiryDays: 2,
      tokenCheck: null,
      syncHealth: null,
      withdrawals: [{ handle: 'elena', name: 'Elena', at: '2026-11-01', played: 0, total: 0, mode: 'annulled' }],
      fairPlaySeen: [],
      flaggedAccounts: flagged,
      now: Date.now(),
    });
    expect(alerts).toEqual([{ kind: 'accountFlag', accounts: [{ handle: 'bruno', tosViolation: true, disabled: false }] }]);
    expect(alertsBadge(alerts)).toEqual({ count: 1, urgent: true });
  });
});

describe('personal historical baseline comparison (baselineShift)', () => {
  it('returns insufficient when either window has fewer than MIN_BASELINE_CHOICES real choices', () => {
    const games = [
      makeGame('g1', 'S1', 1000, MIN_BASELINE_CHOICES - 1, 3),
      makeGame('g2', 'S2', 2000, 20, 18),
    ];
    const res = baselineShift('anna', games, 11, { season: 'S2' });
    expect(res.status).toBe('insufficient');
    expect(res.mode).toBe('earlier-seasons');
  });

  it('reports steady when recent performance matches the player baseline', () => {
    const games = [
      makeGame('g1', 'S1', 1000, 20, 7), // 35%
      makeGame('g2', 'S2', 2000, 20, 8), // 40%
    ];
    const res = baselineShift('anna', games, 11, { season: 'S2' });
    expect(res.status).toBe('steady');
    expect(Math.round(res.deltaChoice)).toBe(5);
  });

  it('detects a sharp jump across seasons, date filters, and chronological splits while ignoring unfinished games', () => {
    const games = [
      makeGame('g1', 'S1', 1000, 25, 5), // 20%
      makeGame('g2', 'S1', 2000, 25, 6), // 24%
      makeGame('g3', 'S2', 3000, 25, 22), // 88%
      makeGame('g4', 'S2', 4000, 25, 23), // 92%
      makeGame('g5', 'S2', 5000, 25, 0, false), // unfinished: ignored
    ];

    const bySeason = baselineShift('anna', games, 11, { season: 'S2' });
    expect(bySeason.status).toBe('jump');
    expect(bySeason.mode).toBe('earlier-seasons');
    expect(bySeason.recentGames).toBe(2);

    const byDate = baselineShift('anna', games, 11, { since: 2500 });
    expect(byDate.status).toBe('jump');
    expect(byDate.mode).toBe('before-period');

    const bySplit = baselineShift('anna', games, 11);
    expect(bySplit.status).toBe('jump');
    expect(bySplit.mode).toBe('recent-split');
  });
});
