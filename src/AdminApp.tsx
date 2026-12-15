import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  AppConfig,
  HistoryGame,
  Settings,
  MessageTemplates,
  NoticeState,
  SeasonArchive,
  TournamentMeta,
} from './types';
import { mergeTournamentMeta } from './lib/tournament';
import { usePersistentState } from './hooks/usePersistentState';
import { useAdminAuth } from './hooks/useAdminAuth';
import { useOrganizerData } from './hooks/useOrganizerData';
import { useLichessSync } from './hooks/useLichessSync';
import { useEloSeeds } from './hooks/useEloSeeds';
import { useSyncHealth } from './hooks/useSyncHealth';
import { useTokenCheck } from './hooks/useTokenCheck';
import { LoadingScreen } from './components/LoadingScreen';
import { Notice } from './components/Notice';
import { RoundsTab } from './tabs/RoundsTab';

// Secondary organizer tabs are loaded on demand so opening #admin on mobile downloads only Turni
const SeasonsTab = lazy(() => import('./tabs/SeasonsTab').then((m) => ({ default: m.SeasonsTab })));
const PlayersTab = lazy(() => import('./tabs/PlayersTab').then((m) => ({ default: m.PlayersTab })));
const SettingsTab = lazy(() => import('./tabs/SettingsTab').then((m) => ({ default: m.SettingsTab })));
const WhatsAppTab = lazy(() => import('./tabs/WhatsAppTab').then((m) => ({ default: m.WhatsAppTab })));
import { applyWithdrawals } from './lib/withdrawals';
import { AlertsPanel } from './components/AdminAlerts';
import { adminAlerts } from './lib/adminAlerts';
import type { FlaggedAccount } from './lib/fairPlay';
import { AdminLogin } from './views/AdminLogin';
import { AdminConsole, AdminTab, isAdminTab } from './views/AdminConsole';
import { useNameOf } from './components/Names';
import { migrateDecisionNotes, saveTournamentFullToFirebase, subscribeToFlaggedAccounts } from './firebaseService';
import { errorMessage } from './lib/utils';
import { usePledges } from './hooks/usePledges';
import { pledgeKeys, pledgeStatus, rulesVersion, samePledgeKeys } from './lib/pledges';
import { ChecklistSection, ChecklistTab, closeReminders, seasonChecklist, toggleTick } from './lib/seasonChecklist';
import { SeasonChecklistPanel } from './components/SeasonChecklistPanel';
import { openSection } from './components/CollapsibleSection';

interface AdminAppProps {
  config: AppConfig;
  setConfig: React.Dispatch<React.SetStateAction<AppConfig>>;
  history: HistoryGame[];
  setHistory: React.Dispatch<React.SetStateAction<HistoryGame[]>>;
  gamesLoaded: boolean;
  seasons: SeasonArchive[];
  storedPledgeKeys?: string[] | null; // see useTournamentSync
}

// Organizer area (#admin): sign-in, rounds, reviews and tournament settings. Loaded on demand by
// App, so visitors of the public page never download it (nor Firebase Authentication).
export default function AdminApp({ config, setConfig, history, setHistory, gamesLoaded, seasons, storedPledgeKeys }: AdminAppProps) {
  const admin = useAdminAuth();

  // v3: "Turno" and "Calendario" became "Turni", an old stored value falls back to it
  const [activeTab, setActiveTabRaw] = usePersistentState<AdminTab>('pairings.adminActiveTab.v3', 'rounds', isAdminTab);

  // Names from the players register (provided by App)
  const nameOf = useNameOf();

  // Round open in the "Turni" tab; empty shows the list of rounds
  const [openRound, setOpenRoundRaw] = usePersistentState<string>("pairings.openRound", "", (v) => typeof v === "string");

  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const triggerToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((cur) => (cur === msg ? null : cur));
    }, 2800);
  };

  const flash = (kind: 'ok' | 'err' | 'warning', text: string, items?: string[]) => {
    setNotice({ kind, text, items });
    if (kind === 'ok') triggerToast(text);
  };

  const setActiveTab = (tab: AdminTab) => {
    setNotice(null);
    setActiveTabRaw(tab);
  };

  const saveFailed = (what: string) => (e: unknown) => flash('err', `Salvataggio ${what} su Firestore non riuscito: ${errorMessage(e)}`);

  // The latest metadata, also for an update made after an await (the end of a round, written once its
  // challenges are on Lichess): merged on a stale copy it would bring back what changed meanwhile
  const latestMeta = useRef(config.tournament);
  latestMeta.current = config.tournament;
  const updateTournamentMeta = (patch: Partial<TournamentMeta>) => {
    const updatedMeta: TournamentMeta = mergeTournamentMeta(latestMeta.current, patch);
    latestMeta.current = updatedMeta;
    setConfig((prev) => ({ ...prev, tournament: updatedMeta }));
    // Who may accept the rules follows the season and its players (lib/pledges.ts pledgeKeys)
    saveTournamentFullToFirebase({ meta: updatedMeta, pledgeKeys: pledgeKeys(updatedMeta.season, config.players) }).catch(saveFailed('del torneo'));
  };
  const updatePlayers = (updatedPlayers: AppConfig['players']) => {
    setConfig((prev) => ({ ...prev, players: updatedPlayers }));
    const season = config.tournament?.season;
    saveTournamentFullToFirebase({ players: updatedPlayers, ...(season ? { pledgeKeys: pledgeKeys(season, updatedPlayers) } : {}) }).catch(saveFailed('dei giocatori'));
  };
  // A tournament saved before the keys existed, or changed elsewhere (the console): put them right
  // once the organizer is in. Only on a document that exists (the rules want its title and season)
  const expectedKeys = config.tournament?.season ? pledgeKeys(config.tournament.season, config.players) : undefined;
  const keysOk = !expectedKeys || storedPledgeKeys === undefined || samePledgeKeys(storedPledgeKeys, expectedKeys);
  useEffect(() => {
    if (!admin.isAuthenticated || keysOk || !expectedKeys) return;
    saveTournamentFullToFirebase({ pledgeKeys: expectedKeys }).catch(saveFailed('dei giocatori che accettano il regolamento'));
  }, [admin.isAuthenticated, keysOk, expectedKeys?.join(',')]);
  // Notes an older version left on the public games go to the private document, once per session
  const notesMoved = useRef(false);
  useEffect(() => {
    if (!admin.isAuthenticated || notesMoved.current) return;
    notesMoved.current = true;
    migrateDecisionNotes().catch((e) => console.warn('Spostamento delle note dei risultati decisi non riuscito:', e));
  }, [admin.isAuthenticated]);
  const updateSchedule = (updatedSchedule: NonNullable<AppConfig['schedule']>) => {
    setConfig((prev) => ({ ...prev, schedule: updatedSchedule }));
    saveTournamentFullToFirebase({ schedule: updatedSchedule }).catch(saveFailed('del calendario'));
  };

  const organizer = useOrganizerData(admin.isAuthenticated, (msg) => flash('err', msg));

  const defaultSettings: Settings = {
    token: "",
    days: config.defaults.days,
    expiry: config.defaults.expiry,
    rated: config.defaults.rated,
    rules: config.defaults.rules,
  };
  // Organizer settings and message texts live in the private Firestore document (same on every device)
  const storedSettings = organizer.settings ?? {};
  const settings: Settings = {
    ...defaultSettings,
    ...storedSettings,
    rules: { ...defaultSettings.rules, ...(storedSettings.rules ?? {}) },
  };
  // Days per move and rated belong to the tournament (shown in the public rules): they win over the organizer settings
  if (config.tournament?.daysPerMove) settings.days = config.tournament.daysPerMove;
  if (typeof config.tournament?.rated === 'boolean') settings.rated = config.tournament.rated;
  // Message texts and bulletin phrases: in config.json only (changed with a redeploy)
  const tpl: MessageTemplates = config.messageTemplates;

  // Results as the standings see them: games annulled or won by forfeit after a withdrawal
  const seasonHistory = applyWithdrawals(history, config.tournament?.withdrawals);

  const lichess = useLichessSync(history, setHistory, flash);
  // Whether the Lichess token still works, asked once per token (lib/tokenCheck.ts)
  const tokenState = useTokenCheck(settings.token || undefined, admin.isAuthenticated && organizer.loaded);
  // Whether the GitHub Action still syncs the results by itself (lib/syncHealth.ts)
  const syncHealth = useSyncHealth(admin.isAuthenticated);

  // Bring the latest Lichess results to the public page as soon as the organizer opens the admin area
  const autoSynced = useRef(false);
  const canAutoSync = admin.isAuthenticated && gamesLoaded;
  useEffect(() => {
    if (!canAutoSync || autoSynced.current) return;
    autoSynced.current = true;
    lichess.sync({ quiet: true });
  }, [canAutoSync]);

  // Where the esordienti start in the Elo del torneo: fixed from Lichess at their first game
  useEloSeeds({
    // After the organizer's settings: the Lichess token is asked with
    enabled: canAutoSync && organizer.loaded,
    config,
    history,
    gameStates: lichess.gameStates,
    seasons,
    onUpdateTournamentMeta: updateTournamentMeta,
    flash,
    nameOf,
    token: settings.token || undefined,
  });

  // Between two seasons: what to do to close the one that ended and prepare the next (lib/seasonChecklist.ts)
  const { pledges, loaded: pledgesLoaded } = usePledges();
  const checklistInput = {
    meta: config.tournament,
    players: config.players,
    schedule: config.schedule ?? [],
    // With the results decided by the organizer: a game decided is over, also when still open on Lichess
    history: seasonHistory,
    gameStates: lichess.gameStates,
    pledges: pledgesLoaded ? pledgeStatus(pledges, config.tournament?.season ?? '', config.players, rulesVersion(config.tournament)) : undefined,
    ticks: organizer.checklist ?? {},
  };
  const checklist = gamesLoaded && organizer.loaded ? seasonChecklist(checklistInput) : null;
  const goTo = (tab: ChecklistTab, section?: ChecklistSection) => {
    setActiveTab(tab);
    if (tab === 'rounds') setOpenRoundRaw('');
    // Once the tab is shown
    if (section) setTimeout(() => openSection(section), 60);
    else window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const setOpenRound = (r: string) => {
    setNotice(null);
    setOpenRoundRaw(r);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const [flaggedAccounts, setFlaggedAccounts] = useState<FlaggedAccount[]>([]);
  useEffect(() => {
    if (!admin.isAuthenticated) return;
    return subscribeToFlaggedAccounts(setFlaggedAccounts);
  }, [admin.isAuthenticated]);

  // The organizer's alerts, behind the 🔔 of the header (lib/adminAlerts.ts): what is left to do
  const alerts = gamesLoaded
    ? adminAlerts({
        meta: config.tournament,
        schedule: config.schedule ?? [],
        history,
        gameStates: lichess.gameStates,
        expiryDays: settings.expiry,
        tokenCheck: tokenState,
        syncHealth,
        withdrawals: config.tournament?.withdrawals ?? [],
        fairPlaySeen: organizer.fairPlaySeen ?? [],
        flaggedAccounts,
        now: Date.now(),
      })
    : [];
  const alertsPanel = (close: () => void) => (
    <AlertsPanel
      alerts={alerts}
      nameOf={nameOf}
      meta={config.tournament}
      actions={{
        openRound: (r) => {
          close();
          setActiveTab('rounds');
          setOpenRound(r);
        },
        openToken: () => {
          close();
          setActiveTab('settings');
          setTimeout(() => openSection('token'), 60);
        },
        fairPlaySeen: organizer.fairPlaySeen ?? [],
        onFairPlaySeen: (ids) => organizer.replaceAll({ fairPlaySeen: ids }),
      }}
    />
  );

  if (!admin.authReady) {
    return <LoadingScreen label="Verifica accesso…" />;
  }

  if (!admin.isAuthenticated) {
    return <AdminLogin error={admin.error} isSigningIn={admin.isSigningIn} onLogin={admin.login} />;
  }

  return (
    <AdminConsole
      title={config.tournament?.title || "Scacchi & Chill"}
      email={admin.email}
      onLogout={admin.logout}
      activeTab={activeTab}
      setActiveTab={setActiveTab}
      isSyncing={lichess.isSyncing}
      lastSyncTime={lichess.lastSyncTime}
      onSync={() => lichess.sync()}
      syncHealth={syncHealth}
      alerts={alerts}
      alertsPanel={alertsPanel}
      toastMessage={toastMessage}
    >
      {checklist && (
        <SeasonChecklistPanel
          checklist={checklist}
          onGo={goTo}
          onTick={(step) => organizer.replaceAll({ checklist: toggleTick(organizer.checklist ?? {}, checklist.key, step) })}
        />
      )}

      {activeTab === 'rounds' && (
        <>
          <Notice notice={notice} />
          <RoundsTab
            openRound={openRound}
            setOpenRound={setOpenRound}
            config={config}
            settings={settings}
            templates={tpl}
            history={history}
            setHistory={setHistory}
            gameStates={lichess.gameStates}
            onUpdateSchedule={updateSchedule}
            onUpdateTournamentMeta={updateTournamentMeta}
            nameOf={nameOf}
            flash={flash}
            triggerToast={triggerToast}
            onMissingToken={() => setActiveTab('settings')}
            onOpenCalendar={() => setActiveTab('seasons')}
            seasons={seasons}
          />
        </>
      )}

      {activeTab !== 'rounds' && (
        <Suspense fallback={<LoadingScreen label="Caricamento sezione…" />}>
          {activeTab === 'whatsapp' && (
            <>
              <Notice notice={notice} />
              <WhatsAppTab
                config={config}
                history={seasonHistory}
                gameStates={lichess.gameStates}
                nameOf={nameOf}
                organizer={organizer}
                flash={flash}
                triggerToast={triggerToast}
                seasons={seasons}
              />
            </>
          )}

          {activeTab === 'players' && (
            <>
              <Notice notice={notice} />
              <PlayersTab
                config={config}
                history={history}
                setHistory={setHistory}
                gameStates={lichess.gameStates}
                seasons={seasons}
                flash={flash}
                onUpdateTournamentMeta={updateTournamentMeta}
                onUpdatePlayers={updatePlayers}
                onUpdateSchedule={updateSchedule}
              />
            </>
          )}

          {activeTab === 'seasons' && (
            <>
              <Notice notice={notice} />
              <SeasonsTab
                config={config}
                settings={settings}
                setSettings={organizer.setSettings}
                history={history}
                setHistory={setHistory}
                onSeasonReset={() => setOpenRoundRaw("")}
                gameStates={lichess.gameStates}
                seasons={seasons}
                flash={flash}
                onUpdateTournamentMeta={updateTournamentMeta}
                onUpdateSchedule={updateSchedule}
                closeReminders={closeReminders(checklistInput)}
              />
            </>
          )}

          {activeTab === 'settings' && (
            <>
              <Notice notice={notice} />
              <SettingsTab
                config={config}
                settings={settings}
                setSettings={organizer.setSettings}
                history={history}
                setHistory={setHistory}
                seasons={seasons}
                organizer={organizer}
                flash={flash}
                onUpdateTournamentMeta={updateTournamentMeta}
                onUpdatePlayers={updatePlayers}
                onUpdateSchedule={updateSchedule}
                tokenCheck={tokenState}
              />
            </>
          )}
        </Suspense>
      )}
    </AdminConsole>
  );
}

