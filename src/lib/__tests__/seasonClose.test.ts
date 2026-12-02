import { describe, expect, it, vi } from 'vitest';
import { closeSeason, SeasonCloseInput, SeasonCloseIO } from '../seasonClose';
import { GameAnalysis, HistoryGame, LichessExportGame, ScheduledMatch, SeasonArchive, TournamentMeta } from '../../types';

const game = (id: string, white: string, black: string): HistoryGame => ({ round: '1', white, black, url: `https://lichess.org/${id}` });
const analysis = (id: string): GameAnalysis => ({ v: 5, id, curve: [50, 70, 100], turns: [] });
const history = [{ ...game('aaaaaaaa', 'anna', 'bruno'), analysis: analysis('aaaaaaaa') }, game('bbbbbbbb', 'carla', 'anna')];
const gameStates: Record<string, LichessExportGame> = {
  aaaaaaaa: { id: 'aaaaaaaa', status: 'mate', winner: 'white' },
  bbbbbbbb: { id: 'bbbbbbbb', status: 'draw' },
};
const input = (patch: Partial<SeasonCloseInput> = {}): SeasonCloseInput => ({
  meta: {
    title: 'Scacchi & Chill',
    season: 'Stagione 2 - Capablanca',
    description: '',
    masterName: 'Capablanca',
    imageUrl: 'media:stagione-2-capablanca',
    subtitle: 'La macchina degli scacchi',
    winners: [{ season: 'Stagione 1', name: 'Bruno', handle: 'bruno' }],
    withdrawals: [{ handle: 'dario', round: '3' } as never],
    masterAnecdotes: [{ title: 'Un aneddoto', text: '…' }],
  },
  players: [
    { handle: 'anna', name: 'Anna' },
    { handle: 'bruno', name: 'Bruno' },
    { handle: 'carla', name: 'Carla' },
  ],
  history,
  gameStates,
  seasons: [],
  nextSeason: '  Stagione 3 - Fischer ',
  nextMaster: ' Bobby Fischer ',
  clearSchedule: true,
  ...patch,
});

// Every step is recorded in one list, so the tests can check the order
function fakeIO(fail: { archive?: boolean; analyses?: boolean; delete?: boolean } = {}) {
  const steps: string[] = [];
  const archives: SeasonArchive[] = [];
  const kept: Record<string, GameAnalysis>[] = [];
  const io = {
    saveSeasonArchive: vi.fn(async (a: SeasonArchive) => {
      steps.push('archive');
      if (fail.archive) throw new Error('rete assente');
      archives.push(a);
    }),
    saveAnalyses: vi.fn(async (a: Record<string, GameAnalysis>) => {
      steps.push('analyses');
      if (fail.analyses) throw new Error('regole non pubblicate');
      kept.push(a);
    }),
    deleteAllGames: vi.fn(async () => {
      steps.push('delete');
      if (fail.delete) throw new Error('permesso negato');
      return history.length;
    }),
    clearHistory: vi.fn(() => steps.push('clearHistory')),
    onSeasonReset: vi.fn(() => steps.push('reset')),
    onUpdateTournamentMeta: vi.fn((_patch: Partial<TournamentMeta>) => steps.push('meta')),
    onUpdateSchedule: vi.fn((_schedule: ScheduledMatch[]) => steps.push('schedule')),
  } satisfies SeasonCloseIO;
  return { io, steps, archives, kept };
}

describe('closeSeason', () => {
  it('archives the season before deleting its games, then starts the next one', async () => {
    const { io, steps, archives } = fakeIO();
    const saved = await closeSeason(input(), io);
    expect(steps).toEqual(['archive', 'analyses', 'delete', 'clearHistory', 'reset', 'meta', 'schedule']);
    expect(archives).toEqual([saved]);
    expect(saved.id).toBe('stagione-2-capablanca');
    expect(saved.champion).toMatchObject({ handle: 'anna', points: 1.5 });
    expect(saved.gamesPlayed).toBe(2);
    expect(saved.games).toHaveLength(2); // the results go to the archive before the games are deleted
  });

  it('starts the next season clean, with the champion in the hall of fame', async () => {
    const { io } = fakeIO();
    await closeSeason(input(), io);
    const patch = io.onUpdateTournamentMeta.mock.calls[0]![0];
    expect(patch).toMatchObject({
      season: 'Stagione 3 - Fischer',
      masterName: 'Bobby Fischer',
      imageUrl: '',
      subtitle: '',
      withdrawals: [],
      masterAnecdotes: [],
      seeds: [],
      roundEnds: [], // the rounds start again from 1
    });
    expect(patch).not.toHaveProperty('roundDays'); // the length of a round stays, as the days per move
    expect(patch.winners?.map((w: { season: string; handle?: string }) => [w.season, w.handle])).toEqual([
      ['Stagione 1', 'bruno'],
      ['Stagione 2 - Capablanca', 'anna'],
    ]);
    expect(io.onUpdateSchedule).toHaveBeenCalledWith([]);
  });

  it('from the next season, a game closed for cheating also costs every trophy, and the rules say so', async () => {
    const { io, archives } = fakeIO();
    await closeSeason(
      input({ meta: { ...input().meta, fairPlayText: '• Se Lichess chiude una partita, il colpevole perde la partita e i punti del turno.', withdrawalText: '• Chi si ritira esce.' } }),
      io
    );
    const patch = io.onUpdateTournamentMeta.mock.calls[0]![0];
    expect(patch.fairPlayAwardsBan).toBe(true);
    expect(patch.fairPlayText).toMatch(/perde la partita e i punti del turno\. Per tutta la stagione non può vincere lo Scudetto, il Trofeo Pillsbury né gli altri premi/);
    // The withdrawal rules say what a late substitute does
    expect(patch.withdrawalText).toMatch(/^• Chi si ritira esce\.\n• Se per chi si ritira si trova un sostituto a stagione in corso/);
    // ... that who was excluded by Lichess comes back only if Lichess clears them
    expect(patch.fairPlayText).toContain('chiuso il suo account o lo ha contrassegnato per violazione delle regole può tornare nel torneo solo se Lichess lo riabilita; non può partecipare con un altro account.');
    // ... and that a doubt can bring the private fair-play check, at the end
    expect(patch.fairPlayText).toMatch(/\n• Se c’è un dubbio, l’organizzatore può analizzare con un motore le partite già finite.*verifica a Lichess, che decide\.$/);
    // The season being closed is archived as it was played, without the new rule
    expect(archives).toHaveLength(1);
  });

  it('keeps the schedule when asked to', async () => {
    const { io, steps } = fakeIO();
    await closeSeason(input({ clearSchedule: false }), io);
    expect(io.onUpdateSchedule).not.toHaveBeenCalled();
    expect(steps).not.toContain('schedule');
  });

  it('keeps the key moments of the analysed games, which go with the games', async () => {
    const { io, kept } = fakeIO();
    await closeSeason(input(), io);
    expect(kept).toEqual([{ aaaaaaaa: analysis('aaaaaaaa') }]);
  });

  it('writes no key moments when no game was analysed', async () => {
    const { io, steps } = fakeIO();
    await closeSeason(input({ history: history.map(({ analysis: _a, ...g }) => g) }), io);
    expect(io.saveAnalyses).not.toHaveBeenCalled();
    expect(steps[1]).toBe('delete');
  });

  it('deletes nothing when the key moments cannot be saved', async () => {
    const { io, steps } = fakeIO({ analyses: true });
    await expect(closeSeason(input(), io)).rejects.toThrow('regole non pubblicate');
    expect(steps).toEqual(['archive', 'analyses']);
    expect(io.deleteAllGames).not.toHaveBeenCalled();
    expect(io.onUpdateTournamentMeta).not.toHaveBeenCalled();
  });

  it('deletes nothing when the archive cannot be saved', async () => {
    const { io, steps } = fakeIO({ archive: true });
    await expect(closeSeason(input(), io)).rejects.toThrow('rete assente');
    expect(steps).toEqual(['archive']);
    expect(io.deleteAllGames).not.toHaveBeenCalled();
    expect(io.clearHistory).not.toHaveBeenCalled();
    expect(io.onUpdateTournamentMeta).not.toHaveBeenCalled();
  });

  it('leaves the season as it is when the games cannot be deleted (the archive is already safe)', async () => {
    const { io, steps, archives } = fakeIO({ delete: true });
    await expect(closeSeason(input(), io)).rejects.toThrow('permesso negato');
    expect(steps).toEqual(['archive', 'analyses', 'delete']);
    expect(archives).toHaveLength(1);
    expect(io.clearHistory).not.toHaveBeenCalled();
    expect(io.onUpdateTournamentMeta).not.toHaveBeenCalled();
    expect(io.onUpdateSchedule).not.toHaveBeenCalled();
  });

  it('replaces the archive of a season closed again, and does not add its champion twice', async () => {
    const first = fakeIO();
    const archived = await closeSeason(input(), first.io);
    const winners = first.io.onUpdateTournamentMeta.mock.calls[0]![0].winners!;
    const again = fakeIO();
    await closeSeason(input({ seasons: [archived], meta: { ...input().meta, winners } }), again.io);
    expect(again.archives[0]!.id).toBe(archived.id);
    expect(again.io.onUpdateTournamentMeta.mock.calls[0]![0].winners).toHaveLength(2);
  });
});
