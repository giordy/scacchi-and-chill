// The fair-play report of one player (Giocatori -> Controllo fair play -> "Report da condividere"):
// a page the organizer can give to the player, or to Lichess, to show what a doubt rests on. Only the
// player's own numbers, beside the other players taken together (never another player's numbers),
// with a verdict by stated rules, the limits and how to clear it up. Hints, never proof.
import {
  EngineMatchGame,
  EngineMatchIndex,
  gamesOf,
  MatchSummary,
  pct,
  playerRows,
  pooled,
  resultFor,
  wilson,
} from './engineMatch';

// Below these the numbers say nothing either way
export const MIN_POSITIONS = 25;
export const MIN_CHOICES = 15;
// Without a band saved, where "always following an engine" starts in the real choices
const BAND_CHOICE_FALLBACK = 60;

export type Verdict = 'few' | 'normal' | 'above' | 'engine';

export interface Assessment {
  verdict: Verdict;
  subject: MatchSummary;
  others: MatchSummary; // every other player of the same games, together
  bestOther?: number; // the highest real-choices rate among the others with enough data (%), no name
  band: { match: [number, number]; choice: [number, number] } | null;
  oneGameShare: number; // the largest share of the player's positions coming from a single game (0-1)
  games: number;
}

// The verdict, on the real choices (the measure that tells most):
// - few: not enough positions to say anything;
// - normal: not clearly above the other players;
// - above: clearly above them (even the low end of the 95% interval), but below what a player always
//   following an engine scores;
// - engine: clearly above them, and as high as a player always following an engine
export function assess(player: string, games: EngineMatchGame[], index: Pick<EngineMatchIndex, 'fromMove' | 'band'>): Assessment {
  const rows = playerRows(games, index.fromMove);
  const mine = gamesOf(player, games, index.fromMove);
  const subject = rows.find((r) => r.player === player)?.summary ?? pooled([]);
  const otherRows = rows.filter((r) => r.player !== player);
  const others = pooled(otherRows);
  const enough = otherRows.filter((r) => r.summary.choices >= MIN_CHOICES);
  const bestOther = enough.length ? Math.max(...enough.map((r) => pct(r.summary.choiceTop1, r.summary.choices))) : undefined;
  const band = index.band.length
    ? {
        match: [Math.min(...index.band.map((b) => b.match)), Math.max(...index.band.map((b) => b.match))] as [number, number],
        choice: [Math.min(...index.band.map((b) => b.choice)), Math.max(...index.band.map((b) => b.choice))] as [number, number],
      }
    : null;
  const oneGameShare = subject.positions ? Math.max(0, ...mine.map((g) => g.summary.positions)) / subject.positions : 0;

  let verdict: Verdict;
  if (subject.positions < MIN_POSITIONS || subject.choices < MIN_CHOICES) verdict = 'few';
  else {
    const rate = pct(subject.choiceTop1, subject.choices);
    const low = wilson(subject.choiceTop1, subject.choices)[0];
    const othersRate = pct(others.choiceTop1, others.choices);
    if (!(low > othersRate)) verdict = 'normal';
    else verdict = rate >= (band?.choice[0] ?? BAND_CHOICE_FALLBACK) ? 'engine' : 'above';
  }
  return { verdict, subject, others, bestOther, band, oneGameShare, games: mine.length };
}

// The verdict in words, and what to do with it
export const VERDICT_TEXT: Record<Verdict, { title: string; text: string; advice: string }> = {
  few: {
    title: 'Dati insufficienti',
    text: 'Ci sono troppo poche posizioni utili per dire qualcosa, in un senso o nell’altro.',
    advice: 'Meglio aspettare altre partite finite.',
  },
  normal: {
    title: 'Nella norma',
    text: 'Sceglie la mossa del motore con una frequenza simile a quella degli altri giocatori del torneo.',
    advice: 'Nessun motivo, dai numeri, per una segnalazione.',
  },
  above: {
    title: 'Sopra la media',
    text: 'Sceglie la mossa del motore più spesso degli altri, e non per caso, ma resta lontano da chi segue sempre un motore: è compatibile con un giocatore più forte o più attento.',
    advice: 'Da solo non è un motivo per segnalarlo; si può riguardare con più partite.',
  },
  engine: {
    title: 'Nella fascia di chi usa un motore',
    text: 'Sceglie la mossa del motore molto più spesso degli altri, e quanto chi giocasse ogni mossa di un motore con un’analisi breve.',
    advice: 'È ragionevole parlarne con il giocatore e chiedere una verifica a Lichess, che ha strumenti e dati migliori. Non è una prova.',
  },
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
const f0 = (x: number) => (Number.isFinite(x) ? x.toFixed(0) : '–');
const per = (k: number, n: number) => (n ? `${f0(pct(k, n))}%` : '–');
const day = (ms: number | string) => new Date(ms).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
const span = (r: [number, number]) => (r[0] === r[1] ? `${r[0]}%` : `${r[0]}–${r[1]}%`);

export interface ReportInput {
  player: string;
  games: EngineMatchGame[]; // already filtered: the period the report speaks of
  index: EngineMatchIndex;
  period: string; // in words, e.g. "Stagione 2, partite dal 1 settembre 2026"
  title: string; // the tournament
}

// The report as a standalone page (HTML), to open, print or save as PDF
export function fairPlayReportHtml({ player, games, index, period, title }: ReportInput): string {
  const nameOf = (h: string) => index.names[h.toLowerCase()] ?? h;
  const name = nameOf(player);
  const a = assess(player, games, index);
  const v = VERDICT_TEXT[a.verdict];
  const s = a.subject;
  const o = a.others;
  const [lo, hi] = wilson(s.top1, s.positions);
  const [clo, chi] = wilson(s.choiceTop1, s.choices);
  const mine = gamesOf(player, games, index.fromMove);

  const rows = [
    `<tr class="hi"><td>${esc(name)}</td><td>${s.positions}</td><td>${per(s.top1, s.positions)} <small>[${f0(lo)}–${f0(hi)}]</small></td><td>${per(s.choiceTop1, s.choices)} <small>su ${s.choices}${s.choices ? `, [${f0(clo)}–${f0(chi)}]` : ''}</small></td><td>${s.nonObvious ? `${s.nonObviousTop1} su ${s.nonObvious}` : '–'}</td><td>${f0(s.cpLoss)}</td></tr>`,
    `<tr><td>Gli altri giocatori, insieme</td><td>${o.positions}</td><td>${per(o.top1, o.positions)}</td><td>${per(o.choiceTop1, o.choices)}</td><td>${per(o.nonObviousTop1, o.nonObvious)}</td><td>${f0(o.cpLoss)}</td></tr>`,
    a.bestOther !== undefined ? `<tr><td>Il più alto tra gli altri</td><td></td><td></td><td>${f0(a.bestOther)}%</td><td></td><td></td></tr>` : '',
    a.band ? `<tr><td>Chi segue sempre un motore<br><small>analisi breve</small></td><td></td><td>${span(a.band.match)}</td><td>${span(a.band.choice)}</td><td></td><td></td></tr>` : '',
  ].join('');

  const gameRows = mine
    .map(
      (g) =>
        `<tr><td>${day(g.game.at)}</td><td class="l">${esc(nameOf(g.opponent))}</td><td class="l">${g.color === 'white' ? 'bianco' : 'nero'}</td><td>${resultFor(g.game, g.color)}</td><td>${g.summary.positions}</td><td>${per(g.summary.top1, g.summary.positions)}</td><td>${g.summary.choices ? `${g.summary.choiceTop1} su ${g.summary.choices}` : '–'}</td><td>${g.summary.nonObvious ? `${g.summary.nonObviousTop1} su ${g.summary.nonObvious}` : '–'}</td><td>${f0(g.summary.cpLoss)}</td><td><a href="https://lichess.org/${esc(g.game.id)}">partita</a></td></tr>`
    )
    .join('');

  const limits = [
    `I dati sono pochi: ${s.positions} posizioni utili in ${a.games} ${a.games === 1 ? 'partita' : 'partite'}. L’intervallo tra parentesi quadre dice dove può stare il valore vero.`,
    a.oneGameShare > 0.5 ? `Più di metà delle posizioni (${f0(a.oneGameShare * 100)}%) viene da una sola partita: un episodio non fa una tendenza.` : '',
    'I numeri dicono come ha giocato, non perché: anche chi migliora molto, e in corrispondenza ragiona con calma, si avvicina al motore.',
    'Il metodo è semplice e non è uno standard: con altre regole le percentuali cambierebbero. Il confronto con gli altri giocatori, misurati allo stesso modo, è la parte che conta.',
    'Lichess ha strumenti e dati che qui non ci sono: decide lui.',
  ].filter(Boolean);

  return `<!doctype html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Analisi delle partite di ${esc(name)}</title>
<style>
body{margin:0;background:#fff;color:#1d1d1b;font:15px/1.5 -apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
main{max-width:820px;margin:0 auto;padding:28px 16px 40px}
h1{font-size:23px;margin:0 0 4px}h2{font-size:17px;margin:26px 0 8px;padding-bottom:4px;border-bottom:1px solid #ddd}
.sub{color:#666;margin:0 0 20px}.box{background:#f6f6f2;border:1px solid #ddd;border-radius:8px;padding:12px 16px}
.verdict{font-size:18px;font-weight:700;margin:0 0 6px}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px;margin:6px 0}
th,td{padding:6px 8px;border-bottom:1px solid #e3e3de;text-align:right;white-space:nowrap}th:first-child,td:first-child,.l{text-align:left;white-space:normal}
th{color:#666;font-weight:600;font-size:12px}tr.hi td{background:#fff3d6;font-weight:600}small{color:#777;font-weight:400}
li{margin:5px 0}.note{color:#666;font-size:13px}button{font:inherit;padding:8px 14px;border-radius:8px;border:1px solid #bbb;background:#f6f6f2;cursor:pointer}
@media print{button{display:none}main{padding:0}tr{break-inside:avoid}}
</style></head><body><main>
<h1>Analisi delle partite di ${esc(name)}</h1>
<p class="sub">${esc(title)} · ${esc(period)} · analisi del ${day(index.at)}</p>
<div class="box"><p class="verdict">${v.title}</p><p>${v.text}</p><p><strong>${v.advice}</strong></p></div>

<h2>I numeri</h2>
<div class="scroll"><table>
<tr><th></th><th>Posizioni</th><th>Come il motore</th><th>Scelte vere</th><th>Non ovvie</th><th>Perdita media</th></tr>
${rows}
</table></div>
<ul class="note">
<li><strong>Posizioni</strong>: le mosse dalla ${index.fromMove}ª in poi (prima è apertura, che si studia e si ricorda), non forzate, in posizioni ancora in equilibrio (chi muove ha tra il 18% e l’82% di possibilità di vincere). Solo partite finite.</li>
<li><strong>Come il motore</strong>: quante volte la mossa giocata è la prima scelta di ${esc(index.engine)} (${index.nodes.toLocaleString('it-IT')} nodi a posizione). Tra parentesi quadre l’intervallo al 95%.</li>
<li><strong>Scelte vere</strong>: lo stesso, solo dove c’erano almeno due mosse buone. Lì trovare proprio la mossa del motore è difficile anche per un giocatore forte: è il dato che distingue di più.</li>
<li><strong>Non ovvie</strong>: le posizioni in cui un’analisi rapida sceglie un’altra mossa, e trovare quella del motore chiede di vedere più lontano. Sono circa una su quattro, quindi poche: una o due mosse cambiano molto il conto. Il giudizio in alto non le usa; vale la pena guardarle una per una sulla scacchiera.</li>
<li><strong>Chi segue sempre un motore</strong>: quanto coinciderebbe chi giocasse ogni mossa di un motore con un’analisi breve. Nemmeno lui arriva al 100%: motori diversi, o lo stesso con meno tempo, scelgono spesso mosse diverse quando ce ne sono più di buone.</li>
<li><strong>Perdita media</strong>: quanto peggiora in media la posizione a ogni mossa, in centesimi di pedone.</li>
<li>Gli altri giocatori sono contati insieme, senza nomi.</li>
</ul>
<p class="note">Il giudizio in alto segue regole fisse: con meno di ${MIN_POSITIONS} posizioni o ${MIN_CHOICES} scelte vere, dati insufficienti; «sopra la media» quando nelle scelte vere anche il valore più basso dell’intervallo supera gli altri giocatori insieme; «nella fascia di chi usa un motore» quando, in più, arriva dove arriva chi segue sempre un motore.</p>

<h2>Partita per partita</h2>
<div class="scroll"><table>
<tr><th>Data</th><th class="l">Avversario</th><th class="l">Colore</th><th>Esito</th><th>Posizioni</th><th>Come il motore</th><th>Scelte vere</th><th>Non ovvie</th><th>Perdita media</th><th></th></tr>
${gameRows}
</table></div>
<p class="note">Molte partite hanno poche posizioni in equilibrio perché si sono decise presto: dicono poco.</p>

<h2>Cosa i numeri non dicono</h2>
<ul>${limits.map((l) => `<li>${l}</li>`).join('')}</ul>

<h2>Come chiarire</h2>
<ul>
<li>Parlarne direttamente, in privato: come ha studiato, e perché ha scelto due o tre mosse delle sue partite migliori.</li>
<li>Una partita dal vivo o a cadenza lenta in videochiamata, con il suo metodo di studio.</li>
<li>Una verifica di Lichess, che decide con i suoi strumenti.</li>
</ul>
<p class="note">Non è un’accusa: è quello che i numeri mostrano, con i loro limiti, perché se ne possa parlare in modo concreto.</p>
<p><button type="button" onclick="window.print()">Stampa o salva in PDF</button></p>
</main></body></html>`;
}
