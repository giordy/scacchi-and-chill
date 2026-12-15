import { initializeApp } from "firebase/app";
import {
  getFirestore,
  collection,
  doc,
  setDoc,
  getDocs,
  getDoc,
  deleteDoc,
  onSnapshot,
  writeBatch,
  updateDoc,
  deleteField,
} from "firebase/firestore";
import firebaseConfigRaw from "../firebase-applet-config.json";
import {
  HistoryGame,
  TournamentMeta,
  Player,
  ScheduledMatch,
  SeasonWinner,
  Settings,
  Withdrawal,
  MasterAnecdote,
  LichessExportGame,
  SeasonArchive,
  EloSeed,
  FamousGame,
  RoundEnd,
  GameDecision,
  GameAnalysis,
} from "./types";
import { cleanDecision } from "./lib/decisions";
import type { SyncStatus } from "./lib/syncHealth";
import { EngineMatchGame, EngineMatchIndex, parseIndex, parseSeasonGames } from "./lib/engineMatch";
import type { FlaggedAccount } from "./lib/fairPlay";

const firebaseConfig = {
  apiKey: firebaseConfigRaw.apiKey,
  authDomain: firebaseConfigRaw.authDomain,
  projectId: firebaseConfigRaw.projectId,
  storageBucket: firebaseConfigRaw.storageBucket,
  messagingSenderId: firebaseConfigRaw.messagingSenderId,
  appId: firebaseConfigRaw.appId,
};

// Initialize Firebase
export const app = initializeApp(firebaseConfig);

// Initialize Cloud Firestore (using specified database ID if present)
export const db = getFirestore(
  app,
  firebaseConfigRaw.firestoreDatabaseId || "(default)"
);

// Default tournament ID for the tournament
export { TOURNAMENT_DOC_ID } from "./lib/firestoreRest";
import { TOURNAMENT_DOC_ID } from "./lib/firestoreRest";

export interface TournamentDocData {
  title?: string;
  season?: string;
  subtitle?: string;
  imageUrl?: string;
  masterName?: string;
  masterOpening?: string;
  masterColor?: string;
  famousGame?: FamousGame;
  description?: string;
  howItWorks?: string;
  fairPlayText?: string;
  fairPlayAwardsBan?: boolean;
  withdrawalText?: string;
  withdrawals?: Withdrawal[];
  masterAnecdotes?: MasterAnecdote[];
  daysPerMove?: number;
  rated?: boolean;
  roundDays?: number;
  roundEnds?: RoundEnd[];
  finalRoundsWait?: number;
  overdueDays?: number;
  winners?: SeasonWinner[];
  roster?: Player[];
  seeds?: EloSeed[];
  players?: Player[];
  schedule?: ScheduledMatch[];
  pledgeKeys?: string[]; // who may accept the rules this season (lib/pledges.ts pledgeKeys)
  updatedAt?: string;
}

// 1. Save or update complete tournament data (meta, players, schedule) in Firestore
export async function saveTournamentFullToFirebase(data: {
  meta?: TournamentMeta;
  players?: Player[];
  schedule?: ScheduledMatch[];
  pledgeKeys?: string[]; // with a new season or new players: see lib/pledges.ts pledgeKeys
}): Promise<void> {
  const ref = doc(db, "tournaments", TOURNAMENT_DOC_ID);
  const payload: Record<string, unknown> = {
    updatedAt: new Date().toISOString(),
  };
  if (data.meta) {
    payload.title = data.meta.title;
    payload.season = data.meta.season;
    if (data.meta.subtitle !== undefined) payload.subtitle = data.meta.subtitle;
    if (data.meta.imageUrl !== undefined) payload.imageUrl = data.meta.imageUrl;
    if (data.meta.masterName !== undefined) payload.masterName = data.meta.masterName;
    if (data.meta.masterOpening !== undefined) payload.masterOpening = data.meta.masterOpening;
    if (data.meta.masterColor !== undefined) payload.masterColor = data.meta.masterColor;
    // Firestore rejects undefined values (a game without a note): the JSON round trip drops them
    if (data.meta.famousGame !== undefined) payload.famousGame = JSON.parse(JSON.stringify(data.meta.famousGame));
    payload.description = data.meta.description;
    if (data.meta.howItWorks !== undefined) payload.howItWorks = data.meta.howItWorks;
    if (data.meta.fairPlayText !== undefined) payload.fairPlayText = data.meta.fairPlayText;
    if (data.meta.fairPlayAwardsBan !== undefined) payload.fairPlayAwardsBan = data.meta.fairPlayAwardsBan;
    if (data.meta.withdrawalText !== undefined) payload.withdrawalText = data.meta.withdrawalText;
    if (data.meta.masterAnecdotes !== undefined) payload.masterAnecdotes = data.meta.masterAnecdotes;
    if (data.meta.withdrawals !== undefined) payload.withdrawals = JSON.parse(JSON.stringify(data.meta.withdrawals));
    if (data.meta.daysPerMove !== undefined) payload.daysPerMove = data.meta.daysPerMove;
    if (data.meta.rated !== undefined) payload.rated = data.meta.rated;
    if (data.meta.roundDays !== undefined) payload.roundDays = data.meta.roundDays;
    if (data.meta.finalRoundsWait !== undefined) payload.finalRoundsWait = data.meta.finalRoundsWait;
    if (data.meta.overdueDays !== undefined) payload.overdueDays = data.meta.overdueDays;
    // A list, not a map: a merge write would keep the keys of a map that were removed
    if (data.meta.roundEnds !== undefined) payload.roundEnds = data.meta.roundEnds.map(({ round, at }) => ({ round, at }));
    // Firestore rejects undefined values (e.g. a winner without notes): the JSON round trip drops them
    if (data.meta.winners !== undefined) payload.winners = JSON.parse(JSON.stringify(data.meta.winners));
    if (data.meta.roster !== undefined) payload.roster = data.meta.roster.map(({ handle, name }) => ({ handle, name }));
    // Firestore rejects undefined values (a seed without a Lichess rating): the JSON round trip drops them
    if (data.meta.seeds !== undefined) payload.seeds = JSON.parse(JSON.stringify(data.meta.seeds));
  }
  if (data.players) {
    payload.players = data.players;
  }
  if (data.schedule) {
    payload.schedule = data.schedule;
  }
  if (data.pledgeKeys) payload.pledgeKeys = data.pledgeKeys;
  await setDoc(ref, payload, { merge: true });
}

// Subscribe to full tournament doc (meta, players, schedule): null while it does not exist yet
export function subscribeToTournamentDoc(
  onUpdate: (doc: TournamentDocData | null) => void,
  onError?: (err: unknown) => void
): () => void {
  const ref = doc(db, "tournaments", TOURNAMENT_DOC_ID);
  return onSnapshot(
    ref,
    (snap) => onUpdate(snap.exists() ? (snap.data() as TournamentDocData) : null),
    (err) => {
      console.warn("Sottoscrizione documento torneo fallita:", err);
      onError?.(err);
    }
  );
}

// Organizer-only notes (player anecdotes).
// Stored in a private document: Firestore rules allow only the admin to read it,
// because the anecdotes are personal and must not be exposed on the public page.
// The same document holds the organizer settings (Lichess token, challenge options),
// so they are the same on every device of the organizer.
export interface OrganizerData {
  anecdotes: Record<string, string>;
  settings?: Partial<Settings>;
  // Lichess ids of the cheating cases the organizer already acknowledged
  fairPlaySeen?: string[];
  // Steps between two seasons ticked by hand (lib/seasonChecklist.ts), by season id
  checklist?: Record<string, string[]>;
}

const organizerRef = () => doc(db, "tournaments", TOURNAMENT_DOC_ID, "private", "organizer");

export async function saveOrganizerData(data: OrganizerData): Promise<void> {
  // Firestore rejects undefined values: the JSON round trip drops them
  const clean = JSON.parse(JSON.stringify(data));
  await setDoc(organizerRef(), { ...clean, updatedAt: new Date().toISOString() });
}

// Calls onUpdate with the stored data, or null when the document does not exist yet.
// Snapshots caused by local writes are skipped so typing is never overwritten by its own echo.
export function subscribeToOrganizerData(
  onUpdate: (data: OrganizerData | null) => void,
  onError?: (err: unknown) => void
): () => void {
  return onSnapshot(
    organizerRef(),
    (snap) => {
      if (snap.metadata.hasPendingWrites) return;
      if (!snap.exists()) {
        onUpdate(null);
        return;
      }
      const d = snap.data();
      onUpdate({
        anecdotes: d.anecdotes ?? {},
        settings: d.settings,
        fairPlaySeen: d.fairPlaySeen ?? [],
        checklist: d.checklist ?? {},
      });
    },
    (err) => {
      console.warn("Sottoscrizione note organizzatore fallita:", err);
      onError?.(err);
    }
  );
}

// The organizer's devices for the notice of a round past its end (lib/organizerPush.ts): a private
// document, read by the GitHub Action "Sincronizza risultati" (scripts/sync-results.mjs)
export interface OrganizerPushDevice {
  endpoint: string;
  p256dh: string;
  auth: string;
  at: number;
}

const organizerPushRef = () => doc(db, "tournaments", TOURNAMENT_DOC_ID, "private", "organizerPush");

export async function readOrganizerPush(): Promise<OrganizerPushDevice[]> {
  const snap = await getDoc(organizerPushRef());
  const list = snap.exists() ? snap.data().subscriptions : undefined;
  return Array.isArray(list) ? list.filter((s) => s && typeof s.endpoint === "string") : [];
}

export async function saveOrganizerPush(subscriptions: OrganizerPushDevice[]): Promise<void> {
  await setDoc(organizerPushRef(), { subscriptions, updatedAt: new Date().toISOString() });
}

// The fair-play check (lib/engineMatch.ts): written by the GitHub Action "Controllo fair play", read
// here only, when the organizer asks for it. null while no analysis was saved
export async function readEngineMatch(): Promise<{ index: EngineMatchIndex; games: EngineMatchGame[] } | null> {
  const ref = (id: string) => doc(db, "tournaments", TOURNAMENT_DOC_ID, "private", id);
  const snap = await getDoc(ref("fairPlay"));
  const index = snap.exists() ? parseIndex(snap.data()) : null;
  if (!index) return null;
  const seasons = await Promise.all(index.seasons.map((s) => getDoc(ref(s.doc))));
  return { index, games: seasons.flatMap((d) => (d.exists() ? parseSeasonGames(d.data().data) : [])) };
}

// When the automatic results sync last ran (lib/syncHealth.ts): written by the GitHub Action
// "Sincronizza risultati", read here only. null while the document does not exist.
export function subscribeToSyncStatus(onUpdate: (status: SyncStatus | null) => void): () => void {
  return onSnapshot(
    doc(db, "tournaments", TOURNAMENT_DOC_ID, "private", "syncStatus"),
    (snap) => {
      if (!snap.exists()) return onUpdate(null);
      const d = snap.data();
      const str = (v: unknown) => (typeof v === "string" ? v : undefined);
      const countOf = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined);
      onUpdate({
        at: str(d.at),
        errorAt: str(d.errorAt),
        error: str(d.error),
        pushDevices: countOf(d.pushDevices),
        cronacaPushDevices: countOf(d.cronacaPushDevices),
        pushDevicesAt: str(d.pushDevicesAt),
      });
    },
    (err) => console.warn("Lettura dello stato della sincronizzazione automatica non riuscita:", err)
  );
}

// Objective Lichess account flags (tosViolation / disabled) written privately by sync-results.mjs
// to private/accountStatus. Admin-only, never public.
export function subscribeToFlaggedAccounts(onUpdate: (accounts: FlaggedAccount[]) => void): () => void {
  return onSnapshot(
    doc(db, "tournaments", TOURNAMENT_DOC_ID, "private", "accountStatus"),
    (snap) => {
      if (!snap.exists()) return onUpdate([]);
      const raw = snap.data()?.flagged;
      if (!Array.isArray(raw)) return onUpdate([]);
      const list: FlaggedAccount[] = raw
        .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object" && typeof (x as Record<string, unknown>).handle === "string")
        .map((x) => ({
          handle: String(x.handle),
          tosViolation: x.tosViolation === true,
          disabled: x.disabled === true,
        }))
        .filter((x) => x.tosViolation || x.disabled);
      onUpdate(list);
    },
    (err) => console.warn("Lettura stato account Lichess non riuscita:", err)
  );
}

// Deletes every game of the tournament (used when starting a new season, after archiving)
export async function deleteAllGames(): Promise<number> {
  const snap = await getDocs(collection(db, "tournaments", TOURNAMENT_DOC_ID, "games"));
  const refs = snap.docs.map((d) => d.ref);
  // A Firestore batch holds at most 500 operations
  for (let i = 0; i < refs.length; i += 400) {
    const batch = writeBatch(db);
    refs.slice(i, i + 400).forEach((r) => batch.delete(r));
    await batch.commit();
  }
  return refs.length;
}

// Restore from a backup: the games collection becomes exactly the given games, results included
export async function replaceAllGames(games: HistoryGame[]): Promise<void> {
  await deleteAllGames();
  for (let i = 0; i < games.length; i += 400) {
    const batch = writeBatch(db);
    games.slice(i, i + 400).forEach((g) => {
      const data: Record<string, unknown> = {
        round: g.round,
        white: g.white,
        black: g.black,
        url: g.url || "",
        createdAt: g.createdAt || g.lichess?.createdAt || Date.now(),
        ...(typeof g.expiresAt === "number" && g.expiresAt > 0 ? { expiresAt: g.expiresAt } : {}),
        updatedAt: new Date().toISOString(),
      };
      // Firestore rejects undefined values: the JSON round trip drops them
      if (g.lichess) data.lichess = JSON.parse(JSON.stringify(g.lichess));
      if (g.decision) data.decision = JSON.parse(JSON.stringify(g.decision));
      batch.set(doc(db, "tournaments", TOURNAMENT_DOC_ID, "games", gameDocIdOf(g)), data);
    });
    await batch.commit();
  }
}

// Archived seasons: publicly readable, written only by the organizer
export async function saveSeasonArchive(archive: SeasonArchive): Promise<void> {
  const ref = doc(db, "tournaments", TOURNAMENT_DOC_ID, "seasons", archive.id);
  await setDoc(ref, archive);
}

// The key moments of the archived seasons' games (lib/seasons.ts archivedAnalyses): one public
// document per Lichess game, written only by the organizer, when a season is closed or restored
export async function saveAnalyses(analyses: Record<string, GameAnalysis>): Promise<void> {
  const entries = Object.entries(analyses);
  for (let i = 0; i < entries.length; i += 400) {
    const batch = writeBatch(db);
    entries.slice(i, i + 400).forEach(([id, a]) => batch.set(doc(db, "tournaments", TOURNAMENT_DOC_ID, "analyses", id), a));
    await batch.commit();
  }
}

export async function loadAllAnalyses(): Promise<Record<string, GameAnalysis>> {
  const snap = await getDocs(collection(db, "tournaments", TOURNAMENT_DOC_ID, "analyses"));
  return Object.fromEntries(snap.docs.map((d) => [d.id, d.data() as GameAnalysis]));
}

export function subscribeToSeasons(onUpdate: (seasons: SeasonArchive[]) => void): () => void {
  return onSnapshot(
    collection(db, "tournaments", TOURNAMENT_DOC_ID, "seasons"),
    (snap) => onUpdate(snap.docs.map((d) => ({ ...(d.data() as SeasonArchive), id: d.id }))),
    (err) => console.warn("Sottoscrizione stagioni fallita:", err)
  );
}

// Uploaded photos (see lib/media.ts): publicly readable, written only by the organizer
export async function saveMediaImage(id: string, dataUrl: string): Promise<void> {
  await setDoc(doc(db, "tournaments", TOURNAMENT_DOC_ID, "media", id), { dataUrl, updatedAt: new Date().toISOString() });
}

export async function loadMediaImage(id: string): Promise<string | null> {
  const snap = await getDoc(doc(db, "tournaments", TOURNAMENT_DOC_ID, "media", id));
  const dataUrl = snap.exists() ? snap.data().dataUrl : null;
  return typeof dataUrl === "string" ? dataUrl : null;
}

export async function loadAllMediaImages(): Promise<Record<string, string>> {
  const snap = await getDocs(collection(db, "tournaments", TOURNAMENT_DOC_ID, "media"));
  const out: Record<string, string> = {};
  snap.docs.forEach((d) => {
    const dataUrl = d.data().dataUrl;
    if (typeof dataUrl === "string") out[d.id] = dataUrl;
  });
  return out;
}

// Predictable ID of a game document: r<round>_<white>_<black>
function gameDocIdOf(game: Pick<HistoryGame, "round" | "white" | "black">): string {
  return `r${game.round}_${game.white}_${game.black}`;
}

// Cancels an acceptance of the rules (lib/pledges.ts): the player accepts again from the rules page
export async function deletePledge(docId: string): Promise<void> {
  await deleteDoc(doc(db, "tournaments", TOURNAMENT_DOC_ID, "pledges", docId));
}

// Deletes the given games (e.g. a round created by mistake)
export async function deleteGamesFromFirebase(games: HistoryGame[]): Promise<void> {
  for (let i = 0; i < games.length; i += 400) {
    const batch = writeBatch(db);
    games.slice(i, i + 400).forEach((g) =>
      batch.delete(doc(db, "tournaments", TOURNAMENT_DOC_ID, "games", gameDocIdOf(g)))
    );
    await batch.commit();
  }
}

// 4. Batch save multiple games
export async function saveGamesBatchToFirebase(
  games: HistoryGame[]
): Promise<void> {
  if (games.length === 0) return;
  const batch = writeBatch(db);
  games.forEach((game) => {
    const gameDocId = gameDocIdOf(game);
    const ref = doc(db, "tournaments", TOURNAMENT_DOC_ID, "games", gameDocId);
    batch.set(
      ref,
      {
        round: game.round,
        white: game.white,
        black: game.black,
        url: game.url || "",
        createdAt: game.createdAt || Date.now(),
        ...(typeof game.expiresAt === "number" && game.expiresAt > 0 ? { expiresAt: game.expiresAt } : {}),
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  });
  await batch.commit();
}

// A game with a new Lichess link (recreated, or created by the players): the old document goes when
// the colors changed (its id has them), and the stored Lichess state of the old link is dropped,
// replaced by the new one when it is already known
export async function replaceGameLink(old: HistoryGame, next: HistoryGame): Promise<void> {
  const batch = writeBatch(db);
  const oldId = gameDocIdOf(old);
  const newId = gameDocIdOf(next);
  if (oldId !== newId) batch.delete(doc(db, "tournaments", TOURNAMENT_DOC_ID, "games", oldId));
  const data: Record<string, unknown> = {
    round: next.round,
    white: next.white,
    black: next.black,
    url: next.url,
    createdAt: next.createdAt || Date.now(),
    ...(typeof next.expiresAt === "number" && next.expiresAt > 0 ? { expiresAt: next.expiresAt } : {}),
    updatedAt: new Date().toISOString(),
  };
  if (next.lichess) data.lichess = JSON.parse(JSON.stringify(next.lichess));
  batch.set(doc(db, "tournaments", TOURNAMENT_DOC_ID, "games", newId), data);
  await batch.commit();
}

// A result decided by the organizer (lib/decisions.ts) on a game, or none to give Lichess' back.
// Only the field `decision`, with the result and its time: the state read from Lichess stays. The
// organizer's note goes to the private document (saveDecisionNote): the games are public.
export async function saveGameDecision(game: Pick<HistoryGame, "round" | "white" | "black">, decision: GameDecision | null): Promise<void> {
  const ref = doc(db, "tournaments", TOURNAMENT_DOC_ID, "games", gameDocIdOf(game));
  await updateDoc(ref, {
    decision: decision ? { result: decision.result, at: decision.at } : deleteField(),
    updatedAt: new Date().toISOString(),
  });
}

// The organizer's notes on decided games, by game document: private/decisionNotes, never public
const decisionNotesRef = () => doc(db, "tournaments", TOURNAMENT_DOC_ID, "private", "decisionNotes");

export async function readDecisionNotes(): Promise<Record<string, string>> {
  const snap = await getDoc(decisionNotesRef());
  const notes = snap.exists() ? snap.data().notes : undefined;
  if (!notes || typeof notes !== "object") return {};
  return Object.fromEntries(Object.entries(notes as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string"));
}

export const decisionNoteKey = (game: Pick<HistoryGame, "round" | "white" | "black">) => gameDocIdOf(game);

// Writes a game's note, or takes it away (null or empty)
export async function saveDecisionNote(game: Pick<HistoryGame, "round" | "white" | "black">, note: string | null): Promise<void> {
  const text = note?.trim();
  await setDoc(decisionNotesRef(), { notes: { [gameDocIdOf(game)]: text ? text : deleteField() } }, { merge: true });
}

// Notes an older version left on the public game documents: moved to the private document and taken
// off the games, once the organizer is in. Returns how many moved
export async function migrateDecisionNotes(): Promise<number> {
  const snap = await getDocs(collection(db, "tournaments", TOURNAMENT_DOC_ID, "games"));
  const withNote = snap.docs.filter((d) => {
    const note = d.data().decision?.note;
    return typeof note === "string";
  });
  for (const d of withNote) {
    const { note, ...decision } = d.data().decision as Record<string, unknown>;
    if (typeof note === "string" && note.trim()) {
      await setDoc(decisionNotesRef(), { notes: { [d.id]: note.trim() } }, { merge: true });
    }
    await updateDoc(d.ref, { decision });
  }
  return withNote.length;
}

// 4b. Salva lo stato Lichess (esito, mosse, apertura) sulle partite corrispondenti
export async function saveLichessStatesToFirebase(
  games: HistoryGame[],
  states: Record<string, LichessExportGame>,
  extractId: (url?: string) => string | undefined
): Promise<number> {
  const batch = writeBatch(db);
  let count = 0;
  games.forEach((game) => {
    const id = extractId(game.url);
    const state = id ? states[id] : undefined;
    if (!state) return;
    const gameDocId = gameDocIdOf(game);
    const ref = doc(db, "tournaments", TOURNAMENT_DOC_ID, "games", gameDocId);
    // Firestore non accetta valori undefined: passiamo per JSON per ripulire l'oggetto
    const clean = JSON.parse(JSON.stringify(state));
    batch.set(
      ref,
      {
        round: game.round,
        white: game.white,
        black: game.black,
        url: game.url || "",
        lichess: clean,
        syncedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    count++;
  });
  if (count > 0) await batch.commit();
  return count;
}

// 6. Real-time subscription to tournament games
export function subscribeToGames(
  onUpdate: (games: HistoryGame[]) => void
): () => void {
  const gamesCol = collection(db, "tournaments", TOURNAMENT_DOC_ID, "games");
  return onSnapshot(
    gamesCol,
    (snap) => {
      const list: HistoryGame[] = [];
      snap.forEach((d) => {
        const data = d.data();
        if (data.round && data.white && data.black) {
          list.push({
            round: String(data.round),
            white: String(data.white),
            black: String(data.black),
            url: String(data.url || ""),
            createdAt: Number(data.createdAt) || undefined,
            ...(Number(data.expiresAt) > 0 ? { expiresAt: Number(data.expiresAt) } : {}),
            lichess: data.lichess || undefined,
            ...(data.analysis ? { analysis: data.analysis } : {}),
            ...(cleanDecision(data.decision) ? { decision: cleanDecision(data.decision) } : {}),
          });
        }
      });
      onUpdate(list);
    },
    (err) => {
      console.warn("Sottoscrizione Firestore non riuscita:", err);
    }
  );
}
