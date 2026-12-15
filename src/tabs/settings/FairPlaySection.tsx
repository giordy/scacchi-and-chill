import React, { useEffect, useMemo, useState } from 'react';
import { readEngineMatch } from '../../firebaseService';
import {
  baselineShift,
  EngineMatchGame,
  EngineMatchIndex,
  FAIR_PLAY_WORKFLOW_URL,
  FEW_POSITIONS,
  filterGames,
  gamesOf,
  MatchSummary,
  MISTAKE,
  pct,
  playerRows,
  pooled,
  resultFor,
  summarize,
  dayStart,
  wilson,
} from '../../lib/engineMatch';
import { assess, fairPlayReportHtml, VERDICT_TEXT } from '../../lib/fairPlayReport';
import { describeFairPlayRun, FairPlayRun, fetchLatestFairPlayRun } from '../../lib/fairPlayWorkflow';
import { LichessMessage } from './LichessMessage';

// The fair-play check: how often each player chose Stockfish's move (lib/engineMatch.ts), from the
// analysis the GitHub Action "Controllo fair play" leaves in a private document. Read only when the
// organizer asks: nobody is watched by default, and nothing of it reaches the public site.
export function FairPlaySection({ title }: { title: string }) {
  const [state, setState] = useState<'idle' | 'loading' | 'empty' | 'error' | 'ready'>('idle');
  const [data, setData] = useState<{ index: EngineMatchIndex; games: EngineMatchGame[] } | null>(null);
  const [latestRun, setLatestRun] = useState<FairPlayRun | null>(null);

  useEffect(() => {
    let active = true;
    fetchLatestFairPlayRun().then((run) => {
      if (active) setLatestRun(run);
    });
    return () => {
      active = false;
    };
  }, []);

  const load = async () => {
    setState('loading');
    fetchLatestFairPlayRun().then(setLatestRun);
    try {
      const d = await readEngineMatch();
      setData(d);
      setState(d ? 'ready' : 'empty');
    } catch (e) {
      console.warn('Lettura del controllo fair play non riuscita:', e);
      setState('error');
    }
  };

  const runStatus = latestRun ? describeFairPlayRun(latestRun) : null;

  return (
    <div>
      <p className="note note-flush">
        Quanto spesso ogni giocatore ha scelto la stessa mossa di Stockfish, partita per partita. Solo per te: non compare sul sito. Sono indizi,
        non prove: con poche partite i numeri ballano, e chi migliora davvero li muove. Se un dubbio resta, la strada è segnalarlo a Lichess.
      </p>
      <p className="note note-sm">
        L'analisi gira su GitHub quando la lanci (20–40 minuti, meno le volte dopo perché rifà solo le partite nuove) e considera solo partite
        finite.
      </p>
      {runStatus && latestRun && (
        <p className="note note-sm" role="status">
          {runStatus.tone === 'running' ? '⏳ ' : runStatus.tone === 'ok' ? '✅ ' : '⚠️ '}
          {runStatus.text} ·{' '}
          <a href={latestRun.url} target="_blank" rel="noopener noreferrer">
            {runStatus.tone === 'running' ? 'Segui su GitHub ↗' : 'Dettagli ↗'}
          </a>
        </p>
      )}
      <div className="actions two">
        <button type="button" className={state === 'ready' ? 'secondary' : 'primary'} disabled={state === 'loading'} onClick={load}>
          {state === 'loading' ? 'Carico…' : state === 'ready' ? "Rileggi l'analisi" : "Mostra l'analisi"}
        </button>
        <a
          className="secondary"
          href={FAIR_PLAY_WORKFLOW_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          ▶ Avvia su GitHub
        </a>
      </div>
      {state === 'empty' && <p className="note note-top-xs">Nessuna analisi salvata: avviala su GitHub con il pulsante qui sopra.</p>}
      {state === 'error' && <p className="note note-top-xs">Lettura non riuscita: riprova tra poco.</p>}
      {state === 'ready' && data && <FairPlayAnalysis index={data.index} games={data.games} title={title} />}
    </div>
  );
}

const f0 = (x: number) => (Number.isFinite(x) ? x.toFixed(0) : '–');
const percent = (k: number, n: number) => (n ? `${f0(pct(k, n))}%` : '–');
const dateOf = (ms: number) => new Date(ms).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });
const range = (xs: number[]) => (xs.length ? (Math.min(...xs) === Math.max(...xs) ? `${xs[0]}%` : `${Math.min(...xs)}–${Math.max(...xs)}%`) : '–');

export function FairPlayAnalysis({ index, games, title }: { index: EngineMatchIndex; games: EngineMatchGame[]; title: string }) {
  const [season, setSeason] = useState('');
  const [since, setSince] = useState('');
  const [player, setPlayer] = useState('');
  const [gameId, setGameId] = useState('');
  const nameOf = (h: string) => index.names[h.toLowerCase()] ?? h;
  const sinceMs = since ? dayStart(since) : undefined;
  const fromMove = index.fromMove;

  const shown = useMemo(
    () => filterGames(games, { season: season || undefined, since: sinceMs }),
    [games, season, sinceMs]
  );
  const rows = useMemo(() => playerRows(shown, fromMove), [shown, fromMove]);
  const all = useMemo(() => pooled(rows), [rows]);
  const mine = useMemo(() => (player ? gamesOf(player, shown, fromMove) : []), [player, shown, fromMove]);
  const open = mine.find((g) => g.game.id === gameId);
  const verdict = useMemo(() => (player ? assess(player, shown, index) : null), [player, shown, index]);
  const baseline = useMemo(
    () => (player ? baselineShift(player, games, fromMove, { season: season || undefined, since: sinceMs }) : null),
    [player, games, fromMove, season, sinceMs]
  );
  // For the Lichess message: every finished game of the player, and the same seasons before the period
  const allMine = useMemo(() => (player ? gamesOf(player, filterGames(games, {}), fromMove) : []), [player, games, fromMove]);
  const before = useMemo(() => {
    if (!player || sinceMs === undefined) return undefined;
    const earlier = filterGames(games, { season: season || undefined }).filter((g) => g.at < sinceMs!);
    return summarize(gamesOf(player, earlier, fromMove).flatMap((g) => g.moves), fromMove);
  }, [player, games, season, sinceMs, fromMove]);

  // The report of the player for the period shown: a standalone page, opened or downloaded
  const report = () => {
    const label = season || 'tutte le stagioni';
    const period = sinceMs !== undefined ? `${label}, partite dal ${new Date(sinceMs).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' })}` : label;
    const html = fairPlayReportHtml({ player, games: shown, index, period, title });
    return URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  };
  const openReport = () => {
    const url = report();
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
  const downloadReport = () => {
    const url = report();
    const a = document.createElement('a');
    a.href = url;
    a.download = `analisi-${nameOf(player).toLowerCase().replace(/[^a-z0-9]+/g, '-')}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  return (
    <>
      <p className="note note-top-xs">
        Analisi del {new Date(index.at).toLocaleString('it-IT', { dateStyle: 'medium', timeStyle: 'short' })}: {index.engine},{' '}
        {index.nodes.toLocaleString('it-IT')} nodi a posizione, {games.length} partite.
      </p>

      <div className="add-form add-form-fair-play">
        <div>
          <label htmlFor="fp-season" className="label-sm">Stagione</label>
          <select id="fp-season" value={season} onChange={(e) => setSeason(e.target.value)}>
            <option value="">Tutte</option>
            {index.seasons.map((s) => (
              <option key={s.key} value={s.label}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="fp-since" className="label-sm">Partite dal</label>
          <input id="fp-since" type="date" value={since} onChange={(e) => setSince(e.target.value)} />
        </div>
      </div>

      <div className="table-responsive">
        <table className="standings-table fair-play-table">
          <thead>
            <tr>
              <th>Giocatore</th>
              <th className="col-center">Partite</th>
              <th className="col-center" title="Posizioni ancora in equilibrio, non forzate, dalla mossa indicata in poi">Posizioni</th>
              <th className="col-center" title="La mossa giocata è la prima scelta di Stockfish; tra parentesi l'intervallo al 95%">Come il motore</th>
              <th className="col-center" title="Lo stesso, solo dove c'erano almeno due mosse buone">Scelte vere</th>
              <th className="col-center" title="Posizioni in cui un'analisi rapida sceglie un'altra mossa: trovare quella del motore chiede di vedere più lontano. Poche posizioni: una o due mosse cambiano molto la percentuale">Non ovvie</th>
              <th className="col-center" title="Quanto peggiora la posizione a ogni mossa, in centesimi di pedone">Perdita media</th>
              <th className="col-center" title={`Mosse che perdono almeno ${MISTAKE} punti di possibilità`}>Errori</th>
              <th className="col-center" title={`Come il motore nelle prime ${fromMove - 1} mosse`}>Apertura</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.player} className={`${r.summary.positions < FEW_POSITIONS ? 'is-few' : ''} ${r.player === player ? 'is-selected' : ''}`}>
                <td>
                  <button
                    type="button"
                    className="link-inline"
                    onClick={() => {
                      setPlayer(r.player === player ? '' : r.player);
                      setGameId('');
                    }}
                  >
                    {nameOf(r.player)}
                  </button>
                </td>
                <td className="col-center">{r.games}</td>
                <SummaryCells s={r.summary} />
              </tr>
            ))}
            <tr className="is-reference">
              <td>Tutti insieme</td>
              <td />
              <SummaryCells s={all} />
            </tr>
            {index.band.length > 0 && (
              <tr className="is-reference">
                <td title={`Chi giocasse sempre la mossa di ${index.engine} con un'analisi più breve (${index.band.map((b) => b.nodes.toLocaleString('it-IT')).join(' e ')} nodi)`}>
                  Chi segue sempre un motore
                </td>
                <td />
                <td />
                <td className="col-center">{range(index.band.map((b) => b.match))}</td>
                <td className="col-center">{range(index.band.map((b) => b.choice))}</td>
                <td colSpan={4} />
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="note note-sm">
        Contano le mosse dalla {fromMove}ª in poi, non forzate, nelle posizioni ancora in equilibrio (chi muove ha tra il 18% e l'82% di
        possibilità). «Scelte vere»: dove c'erano almeno due mosse buone, il dato che distingue di più. «Chi segue sempre un motore»: quanto
        coinciderebbe chi gioca ogni mossa di un motore con un'analisi breve, anche lui lontano dal 100%. «Non ovvie»: dove un'analisi rapida
        sceglie un'altra mossa, e trovare quella del motore chiede di vedere più lontano; sono poche (circa una su quattro), quindi una o due
        mosse cambiano molto il conto: guardale una per una nelle sue partite. In grigio chi ha meno di {FEW_POSITIONS} posizioni: percentuali
        poco affidabili. Tocca un nome per le sue partite.
      </p>

      {player && (
        <>
          <h4 className="fair-play-heading">{nameOf(player)}: partita per partita</h4>
          {mine.length === 0 && <p className="note note-sm">Nessuna sua partita finita nel periodo scelto.</p>}
          {verdict && (
            <p className="note note-sm">
              <strong>Indicazione: {VERDICT_TEXT[verdict.verdict].title.toLowerCase()}.</strong> {VERDICT_TEXT[verdict.verdict].advice}
            </p>
          )}
          {baseline && (
            <p className="note note-sm">
              <strong>Confronto con il proprio storico:</strong>{' '}
              {baseline.status === 'insufficient' ? (
                'dati insufficienti per confrontare le partite recenti con quelle precedenti.'
              ) : baseline.status === 'jump' ? (
                <>
                  salto netto nelle scelte vere rispetto alle proprie partite precedenti (
                  {percent(baseline.before.choiceTop1, baseline.before.choices)} →{' '}
                  {percent(baseline.recent.choiceTop1, baseline.recent.choices)}, +{f0(baseline.deltaChoice)} punti). Indizio da
                  verificare sulle singole partite, non una prova.
                </>
              ) : (
                <>
                  in linea con le proprie partite precedenti (
                  {percent(baseline.before.choiceTop1, baseline.before.choices)} →{' '}
                  {percent(baseline.recent.choiceTop1, baseline.recent.choices)} sulle scelte vere).
                </>
              )}
            </p>
          )}
          <div className="table-responsive">
            <table className="standings-table fair-play-table">
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Avversario</th>
                  <th>Colore</th>
                  <th className="col-center">Esito</th>
                  <th className="col-center">Posizioni</th>
                  <th className="col-center">Come il motore</th>
                  <th className="col-center">Scelte vere</th>
                  <th className="col-center">Non ovvie</th>
                  <th className="col-center">Perdita media</th>
                  <th className="col-center">Errori</th>
                  <th className="col-center">Apertura</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {mine.map((g) => (
                  <tr key={g.game.id} className={g.game.id === gameId ? 'is-selected' : ''}>
                    <td>
                      <button type="button" className="link-inline" onClick={() => setGameId(g.game.id === gameId ? '' : g.game.id)}>
                        {dateOf(g.game.at)}
                      </button>
                    </td>
                    <td>{nameOf(g.opponent)}</td>
                    <td>{g.color === 'white' ? 'bianco' : 'nero'}</td>
                    <td className="col-center">{resultFor(g.game, g.color)}</td>
                    <td className="col-center">{g.summary.positions}</td>
                    <td className="col-center">{percent(g.summary.top1, g.summary.positions)}</td>
                    <td className="col-center">{g.summary.choices ? `${g.summary.choiceTop1} su ${g.summary.choices}` : '–'}</td>
                    <td className="col-center">{g.summary.nonObvious ? `${g.summary.nonObviousTop1} su ${g.summary.nonObvious}` : '–'}</td>
                    <td className="col-center">{f0(g.summary.cpLoss)}</td>
                    <td className="col-center">{g.summary.mistakes}</td>
                    <td className="col-center">{percent(g.summary.openingTop1, g.summary.opening)}</td>
                    <td>
                      <a href={`https://lichess.org/${g.game.id}`} target="_blank" rel="noreferrer">
                        Lichess
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="note note-sm">Tocca la data per vedere le sue mosse.</p>
          <div className="fair-play-report">
            <button type="button" onClick={openReport}>
              Report da condividere
            </button>
            <button type="button" className="secondary" onClick={downloadReport}>
              Scarica
            </button>
          </div>
          <p className="note note-sm">
            Una pagina con i suoi numeri, gli altri giocatori solo insieme e senza nomi, i limiti e come chiarire, per il periodo scelto
            qui sopra; si stampa o si salva in PDF. Pensata per parlarne con il giocatore o per Lichess: il regolamento chiede di non fare accuse nel
            gruppo.
          </p>
          {verdict && (verdict.verdict === 'engine' || verdict.verdict === 'above') ? (
            <LichessMessage
              key={player}
              handle={player}
              nameOf={nameOf}
              allMine={allMine}
              periodMine={mine}
              since={sinceMs}
              index={index}
              player={verdict.subject}
              before={before}
              others={verdict.others}
              strength={verdict.verdict}
            />
          ) : (
            verdict && <p className="note note-sm">Per il periodo scelto i numeri non mostrano niente di insolito: nessun messaggio per Lichess.</p>
          )}
        </>
      )}

      {open && (
        <>
          <h4 className="fair-play-heading">
            Le mosse di {nameOf(player)} contro {nameOf(open.opponent)}, {dateOf(open.game.at)}
          </h4>
          <div className="table-responsive">
            <table className="standings-table fair-play-table fair-play-moves">
              <thead>
                <tr>
                  <th className="col-center">Mossa</th>
                  <th>Giocata</th>
                  <th>Stockfish</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {open.moves.map((m) => {
                  const counted = m.analysed && m.inPlay && !m.forced && m.moveNumber >= fromMove;
                  const notes = [
                    m.top1 && '= motore',
                    m.choice && 'scelta vera',
                    m.nonObvious && (m.top1 ? 'non ovvia, trovata' : 'non ovvia'),
                    m.loss >= MISTAKE && `perde ${f0(m.loss)} punti`,
                    m.forced && 'forzata',
                    m.analysed && !m.inPlay && 'partita già decisa',
                    m.moveNumber < fromMove && 'apertura',
                  ].filter(Boolean);
                  return (
                    <tr key={m.ply} className={`${counted ? '' : 'is-few'} ${m.top1 && counted ? 'is-match' : ''}`}>
                      <td className="col-center">
                        {m.moveNumber}
                        {m.color === 'white' ? '.' : '…'}
                      </td>
                      <td>{m.san}</td>
                      <td>{m.best ?? '–'}</td>
                      <td className="muted-sm">{notes.join(', ')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="note note-sm">
            In grigio le mosse che non contano (apertura, forzate, partita già decisa). Quelle «non ovvie, trovate» sono le prime da guardare
            sulla scacchiera, su Lichess: quanto erano difficili da vedere lo giudichi meglio tu di un numero.
          </p>
        </>
      )}
    </>
  );
}

function SummaryCells({ s }: { s: MatchSummary }) {
  const [lo, hi] = wilson(s.top1, s.positions);
  return (
    <>
      <td className="col-center">{s.positions}</td>
      <td className="col-center">
        {percent(s.top1, s.positions)}
        {s.positions > 0 && <span className="muted-sm"> [{f0(lo)}–{f0(hi)}]</span>}
      </td>
      <td className="col-center">
        {percent(s.choiceTop1, s.choices)}
        {s.choices > 0 && <span className="muted-sm"> su {s.choices}</span>}
      </td>
      <td className="col-center">{s.nonObvious ? `${s.nonObviousTop1} su ${s.nonObvious}` : '–'}</td>
      <td className="col-center">{f0(s.cpLoss)}</td>
      <td className="col-center">{s.mistakes}</td>
      <td className="col-center">{percent(s.openingTop1, s.opening)}</td>
    </>
  );
}
