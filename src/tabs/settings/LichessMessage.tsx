import React, { useEffect, useMemo, useState } from 'react';
import { fetchUser } from '../../lib/lichess';
import { EngineMatchIndex, MatchSummary, pct, PlayerGame } from '../../lib/engineMatch';
import { LICHESS_REPORT_URL, lichessReportMessage, ProfileFacts, profileFacts, suggestedGames } from '../../lib/lichessReport';

// The message for a Lichess report of one player (lib/lichessReport.ts): the games to point to, ticked
// by the organizer (the closest to the engine come ticked), the account's history read from Lichess,
// and an optional note; our own numbers only when asked. Copied and pasted on Lichess' report page.
export function LichessMessage({
  handle,
  nameOf,
  allMine,
  periodMine,
  since,
  index,
  player,
  before,
  others,
  strength,
}: {
  handle: string;
  strength: 'engine' | 'above'; // what the numbers say: the message claims no more than that
  nameOf: (h: string) => string;
  allMine: PlayerGame[]; // every finished tournament game of the player
  periodMine: PlayerGame[]; // those of the period shown, to choose from
  since?: number; // the period's start, when the organizer set one
  index: EngineMatchIndex;
  player: MatchSummary; // the period
  before?: MatchSummary; // before the period, in the same seasons
  others: MatchSummary; // the other players in the period, together
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [withNumbers, setWithNumbers] = useState(false);
  const [note, setNote] = useState('');
  const [profile, setProfile] = useState<ProfileFacts | null>(null);
  // The account's history comes from Lichess: until it answers the message lacks it
  const [profileState, setProfileState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [copied, setCopied] = useState(false);

  // The closest games to the engine come ticked, again for each player and period
  useEffect(() => setSelected(suggestedGames(periodMine)), [periodMine]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setProfile(null);
    setProfileState('loading');
    fetchUser(handle)
      .then((user) => {
        if (!live) return;
        setProfile(profileFacts(user));
        setProfileState(user ? 'ready' : 'failed');
      })
      .catch(() => live && setProfileState('failed'));
    return () => {
      live = false;
    };
  }, [open, handle]);

  const message = useMemo(
    () =>
      lichessReportMessage({
        handle,
        games: allMine,
        selected,
        since,
        profile,
        numbers: withNumbers ? { engine: index.engine, fromMove: index.fromMove, before: since && before?.positions ? before : undefined, player, others } : null,
        note,
        strength,
      }),
    [handle, allMine, selected, since, profile, withNumbers, index, before, player, others, note, strength]
  );

  if (!open) {
    return (
      <button type="button" className="secondary" onClick={() => setOpen(true)}>
        Messaggio per Lichess
      </button>
    );
  }

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="fair-play-lichess">
      <h4 className="fair-play-heading">Messaggio per Lichess</h4>
      <p className="note note-sm">
        In inglese, per i moderatori: il contesto che solo tu puoi dare e le partite da guardare. Spuntate le partite più vicine al motore
        del periodo scelto; scegli tu quali mandare. Il periodo («Partite dal») diventa «da quando è cambiato il gioco».
      </p>
      {periodMine.map((g) => (
        <div className="inline" key={g.game.id}>
          <input id={`fp-lichess-${g.game.id}`} type="checkbox" checked={selected.includes(g.game.id)} onChange={() => toggle(g.game.id)} />
          <label htmlFor={`fp-lichess-${g.game.id}`}>
            {new Date(g.game.at).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' })} contro {nameOf(g.opponent)}{' '}
            <span className="muted-sm">
              ({g.summary.positions} posizioni{g.summary.positions ? `, ${pct(g.summary.top1, g.summary.positions).toFixed(0)}% come il motore` : ''}
              {g.game.status === 'cheat' ? ', chiusa con «cheat detected»' : ''})
            </span>
          </label>
        </div>
      ))}
      <div className="inline">
        <input id="fp-lichess-numbers" type="checkbox" checked={withNumbers} onChange={(e) => setWithNumbers(e.target.checked)} />
        <label htmlFor="fp-lichess-numbers">Aggiungi i numeri della nostra analisi (meglio di no: possono condizionare i moderatori)</label>
      </div>
      <label htmlFor="fp-lichess-note" className="label-sm">
        Una nota tua, in inglese (facoltativa: per esempio come dice di essersi allenato)
      </label>
      <textarea id="fp-lichess-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      <label htmlFor="fp-lichess-message" className="label-sm">
        Il messaggio
        {profileState === 'loading' && ' (sto leggendo il profilo su Lichess…)'}
        {profileState === 'failed' && ' (profilo Lichess non letto: mancano la data dell’account e le sue partite)'}
      </label>
      <textarea id="fp-lichess-message" rows={14} readOnly value={message} />
      <div className="fair-play-report">
        <button type="button" onClick={copy}>
          {copied ? 'Copiato' : 'Copia'}
        </button>
        <a href={LICHESS_REPORT_URL(handle)} target="_blank" rel="noreferrer">
          Apri la segnalazione su Lichess
        </a>
      </div>
      <p className="note note-sm">
        Su Lichess scegli il motivo «Cheat» e incolla il messaggio. La segnalazione è riservata: il giocatore non sa chi l'ha fatta.
      </p>
    </div>
  );
}
