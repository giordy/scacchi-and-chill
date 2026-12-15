import { useEffect, useState } from 'react';
import { Player } from '../types';
import { disablePush, enablePush, PushSetting, pushSupport, refreshPush, savedSetting } from '../lib/push';
import { errorMessage } from '../lib/utils';

export type PushContext = 'matches' | 'cronaca';

// Public push notifications toggle, shared by the Partite and Cronaca tabs (lib/push.ts).
// One subscription per browser with independent toggles for moves/results (#/partite) and
// chronicle highlights (#/cronaca). A player can skip their own games for moves: Lichess tells them already.
export function PushToggle({ players, context = 'matches' }: { players: Player[]; context?: PushContext }) {
  const support = pushSupport();
  const [setting, setSetting] = useState<PushSetting | null>(savedSetting);
  const [open, setOpen] = useState(false);
  const [moves, setMoves] = useState(setting ? setting.moves : context === 'matches');
  const [cronaca, setCronaca] = useState(setting ? setting.cronaca : context === 'cronaca');
  const [skip, setSkip] = useState(setting?.skip ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    refreshPush()
      .then((s) => {
        if (!alive) return;
        setSetting(s);
        if (s) {
          setMoves(s.moves);
          setCronaca(s.cronaca);
          setSkip(s.skip);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (support === 'none') return null;

  const toggleOpen = () => {
    setOpen((was) => {
      if (!was) {
        const current = savedSetting();
        setSetting(current);
        setMoves(current ? current.moves : context === 'matches');
        setCronaca(current ? current.cronaca : context === 'cronaca');
        setSkip(current?.skip ?? '');
        setError('');
      }
      return !was;
    });
  };

  const run = async (action: () => Promise<PushSetting | null>) => {
    setBusy(true);
    setError('');
    try {
      const next = await action();
      setSetting(next);
      setMoves(next ? next.moves : context === 'matches');
      setCronaca(next ? next.cronaca : context === 'cronaca');
      setSkip(next?.skip ?? '');
      setOpen(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const dirty = !setting || moves !== setting.moves || cronaca !== setting.cronaca || (moves && skip !== setting.skip);
  const anySelected = moves || cronaca;
  const activeHere = Boolean(setting && (context === 'cronaca' ? setting.cronaca : setting.moves));
  const buttonLabel = activeHere ? '🔔 Avvisi attivi' : setting ? '🔔 Altri avvisi attivi' : '🔕 Avvisami';
  const panelId = `push-panel-${context}`;
  const skipId = `push-skip-${context}`;

  return (
    <>
      <button type="button" className="push-button" aria-expanded={open} aria-controls={panelId} onClick={toggleOpen}>
        {buttonLabel}
      </button>
      {open && (
        <div id={panelId} className="push-panel">
          {support === 'ios-browser' ? (
            <p className="note m-0">
              Su iPhone e iPad gli avvisi arrivano solo dall'app: in Safari tocca Condividi, poi «Aggiungi alla schermata Home», e apri il sito da lì.
            </p>
          ) : support === 'denied' ? (
            <p className="note m-0">Le notifiche di questo sito sono bloccate: si riattivano dalle impostazioni del browser.</p>
          ) : (
            <>
              <div className="push-choices" role="group" aria-label="Tipo di avvisi">
                <label className="push-choice">
                  <input type="checkbox" checked={moves} onChange={(e) => setMoves(e.target.checked)} disabled={busy} />
                  <span>
                    <strong>Mosse e risultati</strong>
                    <small>Una notifica quando c'è una mossa o una partita finisce</small>
                  </span>
                </label>
                <label className="push-choice">
                  <input type="checkbox" checked={cronaca} onChange={(e) => setCronaca(e.target.checked)} disabled={busy} />
                  <span>
                    <strong>Notizie della cronaca</strong>
                    <small>Inizio e fine turno, cambio in testa, serie di vittorie, fine stagione</small>
                  </span>
                </label>
              </div>
              {moves && (
                <>
                  <label htmlFor={skipId} className="sr-only">Le tue partite</label>
                  <select id={skipId} className="filter-select" value={skip} onChange={(e) => setSkip(e.target.value)} disabled={busy}>
                    <option value="">Tutte le partite</option>
                    {players.map((p) => (
                      <option key={p.handle} value={p.handle.toLowerCase()}>
                        Tranne le mie: sono {p.name}
                      </option>
                    ))}
                  </select>
                </>
              )}
              <div className="push-actions">
                {dirty && anySelected && (
                  <button type="button" className="primary" disabled={busy} onClick={() => run(() => enablePush(moves ? skip : '', { moves, cronaca }))}>
                    {setting ? 'Salva' : 'Attiva'}
                  </button>
                )}
                {setting && (
                  <button type="button" className="secondary" disabled={busy} onClick={() => run(() => disablePush().then(() => null))}>
                    Disattiva tutto
                  </button>
                )}
              </div>
              {!anySelected && !setting && <p className="note m-0">Scegli almeno un tipo di avviso.</p>}
              {error && (
                <p className="push-error" role="alert">
                  {error}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
