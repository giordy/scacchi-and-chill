// The message for a Lichess report (Giocatori -> Controllo fair play -> "Messaggio per Lichess"):
// the context only the organizer can give (a private tournament, the account's history, when the
// play changed) and the games to look at, in English for Lichess' moderators. Our own numbers are
// left out unless asked: Lichess has better tools, and a number of ours could weigh on the review.
import { MatchSummary, pct, PlayerGame } from './engineMatch';

export const LICHESS_REPORT_URL = (handle: string) => `https://lichess.org/report?username=${encodeURIComponent(handle)}`;

// What the account's public profile says (lichess.org/api/users)
export interface ProfileFacts {
  createdAt?: number; // ms
  total?: number; // every game the account played on Lichess
  perfs: { name: string; games: number }[]; // the kinds it played, most first
}

const PERF_NAMES: Record<string, string> = {
  correspondence: 'correspondence',
  classical: 'classical',
  rapid: 'rapid',
  blitz: 'blitz',
  bullet: 'bullet',
  ultraBullet: 'ultrabullet',
};

export function profileFacts(user: unknown): ProfileFacts | null {
  if (!user || typeof user !== 'object') return null;
  const u = user as { createdAt?: unknown; count?: { all?: unknown }; perfs?: Record<string, { games?: unknown }> };
  const perfs = Object.entries(u.perfs ?? {})
    .filter(([k, v]) => PERF_NAMES[k] && typeof v?.games === 'number' && (v.games as number) > 0)
    .map(([k, v]) => ({ name: PERF_NAMES[k], games: v.games as number }))
    .sort((a, b) => b.games - a.games);
  return {
    createdAt: typeof u.createdAt === 'number' ? u.createdAt : undefined,
    total: typeof u.count?.all === 'number' ? u.count.all : undefined,
    perfs,
  };
}

// The games worth pointing to: those where the player chose the engine's move most, with enough
// positions in play to mean something; at most four, the closest to the engine first
export function suggestedGames(mine: PlayerGame[]): string[] {
  const rate = (g: PlayerGame) => pct(g.summary.top1, g.summary.positions);
  return mine
    .filter((g) => g.summary.positions >= 5 && (rate(g) >= 70 || (g.summary.choices >= 3 && pct(g.summary.choiceTop1, g.summary.choices) >= 60)))
    .sort((a, b) => rate(b) - rate(a) || b.summary.positions - a.summary.positions)
    .slice(0, 4)
    .map((g) => g.game.id);
}

const month = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const f0 = (x: number) => (Number.isFinite(x) ? x.toFixed(0) : '–');

export interface ReportMessageInput {
  handle: string; // the Lichess account
  games: PlayerGame[]; // the account's finished tournament games, every season, in order
  selected: string[]; // the games to point to (Lichess ids)
  // What the numbers say (lib/fairPlayReport.ts assess): the message claims no more than that
  strength: 'engine' | 'above';
  since?: number; // when the play changed, if the organizer says so (ms)
  profile: ProfileFacts | null;
  // Our numbers, only when asked: the player before and since `since` (or all), and the others together
  numbers?: { engine: string; fromMove: number; before?: MatchSummary; player: MatchSummary; others: MatchSummary } | null;
  note?: string; // the organizer's own words, in English
}

export function lichessReportMessage(input: ReportMessageInput): string {
  const { handle, games, selected, since, profile, numbers, note, strength } = input;
  const context: string[] = [];
  const kinds = profile?.perfs.map((p) => `${p.games} ${p.name}`).join(', ');
  if (profile?.createdAt) context.push(`The account was created in ${month(profile.createdAt)}.`);
  if (profile?.total !== undefined) {
    context.push(`It has played ${profile.total} games on Lichess${kinds ? ` (rated: ${kinds})` : ''}; ${games.length} of them are finished games of our tournament.`);
  } else {
    context.push(`It has ${games.length} finished games in our tournament${kinds ? `; its rated games on Lichess: ${kinds}` : ''}.`);
  }
  if (games.length) context.push(`Its first game in our tournament was on ${day(games[0].game.at)}.`);
  const closer =
    strength === 'engine'
      ? 'its moves look much closer to the engine than those of the other players in the tournament, including players with years of experience on Lichess.'
      : 'its moves look closer to the engine than those of the other players in the tournament.';
  context.push(since ? `From ${day(since)} on, ${closer}` : closer[0].toUpperCase() + closer.slice(1));
  if (numbers) {
    const r = (s: MatchSummary) => `${f0(pct(s.top1, s.positions))}% of ${s.positions} positions`;
    const who = numbers.before ? `in ${r(numbers.before)} before ${day(since!)}, and in ${r(numbers.player)} from then on` : `in ${r(numbers.player)}`;
    context.push(
      `In my own simple analysis (${numbers.engine}, moves from move ${numbers.fromMove} on, only balanced positions; not a standard method, just to show the contrast), it played the engine's first choice ${who}; the other players in the tournament: ${f0(pct(numbers.others.top1, numbers.others.positions))}%.`
    );
  }

  const byId = new Map(games.map((g) => [g.game.id, g]));
  const links = selected
    .map((id) => byId.get(id))
    .filter((g): g is PlayerGame => !!g)
    .sort((a, b) => a.game.at - b.game.at)
    .map((g) => {
      const url = `https://lichess.org/${g.game.id}`;
      if (g.game.status !== 'cheat') return `- ${url}`;
      const side = g.color === 'white' ? 'White' : 'Black';
      const other = g.color === 'white' ? 'Black' : 'White';
      // Lichess gives the game to the side that did not cheat
      return g.game.winner === g.color
        ? `- ${url} – please note: this game ended with "cheat detected" against its opponent (${other}). I am not reporting the opponent; I include this game only because of ${handle}'s own moves as ${side}.`
        : `- ${url} – this game already ended with "cheat detected" against ${handle}.`;
    });

  return [
    `I organize a private correspondence tournament among friends on Lichess, and I'd like to ask for a review of the account ${handle}.`,
    '',
    'Context:',
    ...context.map((c) => `- ${c}`),
    ...(links.length ? ['', 'Games I would ask you to look at:', ...links] : []),
    ...(note?.trim() ? ['', note.trim()] : []),
    '',
    "I'm not accusing anyone; I'd just like an expert review, since I can't judge it myself.",
    '',
    'Thank you.',
  ].join('\n');
}
