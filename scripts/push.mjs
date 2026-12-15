// Push notifications of the moves (GitHub Action "Sincronizza risultati", after the sync): who
// switched them on from the Partite tab gets one notification per run, with the moves made and the
// games ended since the run before.
// - who: tournaments/<id>/pushSubscriptions, written by the public page (src/lib/push.ts), never
//   readable from the site; subscriptions the push service calls gone are deleted here
// - what was already told: tournaments/<id>/private/push, the last move's time and the end of every game. With
//   no such document (the first run) nothing is sent: the state is only recorded, so switching the
//   notifications on does not send the whole season
// - how: Web Push (RFC 8291 encryption, RFC 8292 VAPID), with node:crypto and no library. The private
//   key is the secret VAPID_PRIVATE_KEY; its public half is in push.json, for the page
import crypto from 'node:crypto';

const isFinal = (s) => Boolean(s && s.status && s.status !== 'created' && s.status !== 'started');
// Games that ended without being played are not news
const UNPLAYED = new Set(['aborted', 'noStart']);

// The push services of the browsers: the only addresses the run sends to (firestore.rules checks the
// same when a subscription is written)
export const PUSH_ENDPOINT = /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)\/\S+$/;

// What to tell since the last run, and the state to keep. games: the season's games with their
// Lichess id (id, white, black, round); states: their state from Lichess, by id (missing: not read
// now); prev: the state kept by the run before, null on the first run.
// Lichess hides the last 3 half-moves of an ongoing game (anti-cheat, src/lib/utils.ts HIDDEN_PLIES):
// the moves it lists are old ones, so a notification never names them. What Lichess gives right is
// the time of the last move: a later one means somebody moved.
export function movesNews(games, states, prev) {
  const next = {};
  const news = [];
  games.forEach((g) => {
    const before = prev?.games?.[g.id];
    const s = states[g.id];
    if (!s) {
      if (before) next[g.id] = before;
      return;
    }
    const at = typeof s.lastMoveAt === 'number' ? s.lastMoveAt : 0;
    const final = isFinal(s);
    next[g.id] = { at, final };
    if (!prev) return;
    // A game kept before the time was (plies only): recorded now, told from the next move
    const was = before ?? { at: 0, final: false };
    const ended = final && !was.final && !UNPLAYED.has(s.status);
    const moved = !final && s.status === 'started' && was.at !== undefined && at > was.at;
    if (moved || ended) news.push({ id: g.id, white: g.white, black: g.black, round: g.round, ended, winner: s.winner, at });
  });
  return { news, state: { games: next } };
}

// Whether the state to keep is the one already kept (then it is not written again)
export const sameState = (prev, next) =>
  Boolean(prev) &&
  JSON.stringify(prev.games ?? {}) === JSON.stringify(next.games ?? {}) &&
  JSON.stringify(prev.chronicle ?? null) === JSON.stringify(next.chronicle ?? null);

function resultText(item, nameOf) {
  if (item.winner) return `vince ${nameOf(item.winner === 'white' ? item.white : item.black)} (${item.winner === 'white' ? '1-0' : '0-1'})`;
  return 'patta (½-½)';
}

const MAX_LINES = 6;

// The notification for one subscriber: null when nothing is left once their own games are skipped
// (skip: their Lichess handle, they get their own moves from Lichess already) and the moves they have
// already seen on the Partite tab (seen: the last move seen of each game, written by the page, see
// src/lib/push.ts reportSeenMoves). The end of a game is told anyway: the page does not record it.
export function notificationFor(news, nameOf, skip, seen) {
  const k = skip?.toLowerCase();
  const seenAt = (id) => (seen && typeof seen === 'object' ? Number(seen[id]) || 0 : 0);
  const mine = news.filter((n) => (!k || (n.white.toLowerCase() !== k && n.black.toLowerCase() !== k)) && (n.ended || !(n.at > 0 && seenAt(n.id) >= n.at)));
  if (mine.length === 0) return null;
  const pair = (n) => `${nameOf(n.white)} – ${nameOf(n.black)}`;
  const round = (n) => (n.round ? `Turno ${n.round}: ` : '');
  if (mine.length === 1) {
    const n = mine[0];
    return { title: pair(n), body: round(n) + (n.ended ? `finita, ${resultText(n, nameOf)}` : 'nuova mossa'), hash: '#/partite' };
  }
  const lines = mine.slice(0, MAX_LINES).map((n) => (n.ended ? `${pair(n)}: finita, ${resultText(n, nameOf)}` : pair(n)));
  if (mine.length > MAX_LINES) lines.push(`e altre ${mine.length - MAX_LINES}`);
  const ended = mine.filter((n) => n.ended).length;
  return { title: ended === mine.length ? `${mine.length} partite finite` : `Si muove in ${mine.length} partite`, body: lines.join('\n'), hash: '#/partite' };
}

// ---- Cronaca: low-noise highlight notifications (#/cronaca) ----

function pointsText(pts) {
  const whole = Math.floor(pts);
  const half = pts - whole >= 0.5;
  const label = pts === 1 ? 'punto' : 'punti';
  return `${half ? (whole === 0 ? '½' : `${whole}½`) : String(whole)} ${label}`;
}

function scoredOutcome(g, states, idOf) {
  if (g.decision?.result) return { result: g.decision.result, at: Number(g.decision.at) || 0 };
  const id = idOf ? idOf(g.url) : g.id;
  const s = BY_ORGANIZER.has(g.lichess?.status) ? g.lichess : (id && states[id]) || g.lichess;
  if (!s || !isFinal(s) || UNPLAYED.has(s.status)) return null;
  const result = s.status === 'doubleLoss' ? '0-0' : s.winner === 'white' ? '1-0' : s.winner === 'black' ? '0-1' : '1/2-1/2';
  return { result, at: Number(s.lastMoveAt) || Number(g.createdAt) || 0 };
}

// High-signal chronicle events since the previous sync run, and the next state to persist in
// private/push.chronicle. On the first run (no prev.chronicle) or after a season change, only
// records the snapshot so turning notifications on never replays old events.
function applyWithdrawalsForChronicle(games, schedule, withdrawals) {
  const lower = (h) => String(h ?? '').toLowerCase();
  const involves = (g, h) => lower(g.white) === h || lower(g.black) === h;
  const same = (a, b) => String(a.round) === String(b.round) && lower(a.white) === lower(b.white) && lower(a.black) === lower(b.black);
  let outGames = [...games];
  let outSchedule = [...schedule];
  for (const w of withdrawals ?? []) {
    const h = lower(w?.handle);
    if (!h) continue;
    if (w.mode === 'annulled') {
      outGames = outGames.filter((g) => !involves(g, h));
      outSchedule = outSchedule.filter((m) => !involves(m, h));
    } else if (w.mode === 'forfeit') {
      const forfeits = Array.isArray(w.forfeits) ? w.forfeits : [];
      outGames = [
        ...outGames.filter((g) => !forfeits.some((f) => same(f, g))),
        ...forfeits.map((f) => ({
          ...f,
          url: '',
          lichess: { id: '', status: 'forfeit', winner: lower(f.white) === h ? 'black' : 'white' },
        })),
      ];
    } else if (w.replacedBy?.handle) {
      const to = w.replacedBy.handle;
      const swap = (x) => (involves(x, h) ? { ...x, white: lower(x.white) === h ? to : x.white, black: lower(x.black) === h ? to : x.black } : x);
      outGames = outGames.map(swap);
      outSchedule = outSchedule.map(swap);
    }
  }
  return { games: outGames, schedule: outSchedule };
}

export function chronicleNews(tournament, games, states, prev, idOf) {
  const season = String(tournament?.season ?? '');
  const lower = (h) => String(h).toLowerCase();
  const rawSchedule = Array.isArray(tournament?.schedule) ? tournament.schedule : [];
  const { games: effectiveGames, schedule } = applyWithdrawalsForChronicle(games, rawSchedule, tournament?.withdrawals);
  const names = new Set([...schedule.map((m) => String(m.round)), ...effectiveGames.map((g) => String(g.round))]);
  const allRounds = [...names].sort(byRound);

  const startedRounds = [];
  const endedRounds = [];
  const finished = [];

  for (const r of allRounds) {
    const scheduled = schedule.filter((m) => String(m.round) === r);
    const created = effectiveGames.filter((g) => String(g.round) === r && (g.url || g.decision || g.lichess?.status === 'forfeit'));
    const realCreated = created.filter((g) => g.lichess?.status !== 'forfeit');
    if (realCreated.length > 0) startedRounds.push(r);
    let realDoneCount = 0;
    for (const g of created) {
      const out = scoredOutcome(g, states, idOf);
      if (out) {
        if (g.lichess?.status !== 'forfeit') realDoneCount++;
        finished.push({ round: r, white: lower(g.white), black: lower(g.black), result: out.result, at: out.at, key: `${r}|${lower(g.white)}|${lower(g.black)}` });
      }
    }
    const expected = scheduled.length > 0 ? scheduled.length : realCreated.length;
    if (expected > 0 && realCreated.length >= expected && realDoneCount === realCreated.length) endedRounds.push(r);
  }

  // Standings with tournament tiebreaks (points, Sonneborn-Berger, wins)
  const pts = new Map();
  const wins = new Map();
  const addPts = (h, v) => pts.set(h, (pts.get(h) ?? 0) + v);
  for (const g of finished) {
    if (g.result === '1-0') {
      addPts(g.white, 1);
      addPts(g.black, 0);
      wins.set(g.white, (wins.get(g.white) ?? 0) + 1);
    } else if (g.result === '0-1') {
      addPts(g.white, 0);
      addPts(g.black, 1);
      wins.set(g.black, (wins.get(g.black) ?? 0) + 1);
    } else if (g.result === '1/2-1/2') {
      addPts(g.white, 0.5);
      addPts(g.black, 0.5);
    }
  }
  const sb = new Map();
  const addSb = (h, v) => sb.set(h, (sb.get(h) ?? 0) + v);
  for (const g of finished) {
    if (g.result === '1-0') addSb(g.white, pts.get(g.black) ?? 0);
    else if (g.result === '0-1') addSb(g.black, pts.get(g.white) ?? 0);
    else if (g.result === '1/2-1/2') {
      addSb(g.white, (pts.get(g.black) ?? 0) / 2);
      addSb(g.black, (pts.get(g.white) ?? 0) / 2);
    }
  }
  const cmpRank = (a, b) => b.pts - a.pts || b.sb - a.sb || b.wins - a.wins;
  const ranked = [...pts.keys()]
    .map((h) => ({ handle: h, pts: pts.get(h) ?? 0, sb: sb.get(h) ?? 0, wins: wins.get(h) ?? 0 }))
    .sort(cmpRank);
  const soleOf = (list) =>
    list.length > 0 && list[0].pts > 0 && (list.length === 1 || cmpRank(list[0], list[1]) < 0) ? list[0] : null;
  const top = soleOf(ranked);
  const leader = top ? top.handle : null;
  const leaderPoints = top ? top.pts : 0;

  // Fair-play disqualified players (status === 'cheat' on a game, when fairPlayAwardsBan is enabled)
  // keep their standings points but cannot win the season title (matching outForFairPlay / scudettoContenders).
  // Read from raw `games` before replacement renaming so a substitute never inherits a cheating ban.
  const banned = new Set();
  if (tournament?.fairPlayAwardsBan !== false) {
    const annulled = new Set((tournament?.withdrawals ?? []).filter((w) => w?.mode === 'annulled').map((w) => lower(w.handle)));
    for (const g of games) {
      if (annulled.has(lower(g.white)) || annulled.has(lower(g.black))) continue;
      const id = idOf?.(g.url);
      const s = (id && states?.[id]) || g.lichess;
      if (s?.status === 'cheat' && (s.winner === 'white' || s.winner === 'black')) {
        banned.add(lower(s.winner === 'white' ? g.black : g.white));
      }
    }
  }
  const champion = soleOf(ranked.filter((r) => !banned.has(r.handle)));

  // Current winning streaks (3+ consecutive wins)
  finished.sort((a, b) => byRound(a.round, b.round) || a.at - b.at || a.key.localeCompare(b.key));
  const curStreak = new Map();
  for (const g of finished) {
    if (g.result === '1-0') {
      curStreak.set(g.white, (curStreak.get(g.white) ?? 0) + 1);
      curStreak.set(g.black, 0);
    } else if (g.result === '0-1') {
      curStreak.set(g.black, (curStreak.get(g.black) ?? 0) + 1);
      curStreak.set(g.white, 0);
    } else {
      curStreak.set(g.white, 0);
      curStreak.set(g.black, 0);
    }
  }
  const streaks = Object.fromEntries([...curStreak.entries()].filter(([, n]) => n >= 3).sort(([a], [b]) => a.localeCompare(b)));

  const withdrawals = [...new Set((tournament?.withdrawals ?? []).map((w) => lower(w?.handle ?? '')).filter(Boolean))].sort();
  const seasonEnded = allRounds.length > 0 && endedRounds.length === allRounds.length;

  const state = { season, rounds: startedRounds, endedRounds, leader, streaks, withdrawals, seasonEnded };
  const before = prev?.chronicle;
  if (!before || before.season !== season) return { events: [], state };

  const events = [];
  const prevRounds = new Set(before.rounds ?? []);
  const prevEnded = new Set(before.endedRounds ?? []);
  const prevWithdrawals = new Set(before.withdrawals ?? []);

  for (const r of startedRounds) {
    if (!prevRounds.has(r)) events.push({ kind: 'round', round: r });
  }
  if (seasonEnded && !before.seasonEnded) {
    events.push({ kind: 'end', leader: champion?.handle ?? null, points: champion?.pts ?? 0 });
  } else {
    for (const r of endedRounds) {
      if (!prevEnded.has(r)) events.push({ kind: 'roundEnd', round: r });
    }
  }
  if (leader && leader !== before.leader && !(seasonEnded && !before.seasonEnded)) {
    events.push({ kind: 'leader', handle: leader, points: leaderPoints });
  }
  for (const [handle, count] of Object.entries(streaks)) {
    if (count > (before.streaks?.[handle] ?? 0)) events.push({ kind: 'streak', handle, count });
  }
  for (const handle of withdrawals) {
    if (!prevWithdrawals.has(handle)) events.push({ kind: 'withdrawal', handle });
  }

  return { events, state };
}

function chronicleLine(ev, nameOf) {
  switch (ev.kind) {
    case 'round':
      return `⚔️ Inizia il Turno ${ev.round}`;
    case 'roundEnd':
      return `🏁 Turno ${ev.round} concluso`;
    case 'leader':
      return `👑 ${nameOf(ev.handle)} va in testa da solo (${pointsText(ev.points)})`;
    case 'streak':
      return `🔥 ${nameOf(ev.handle)}: ${ev.count} vittorie di fila`;
    case 'withdrawal':
      return `👋 ${nameOf(ev.handle)} lascia il torneo`;
    case 'end':
      return ev.leader ? `🏆 Stagione conclusa: vince ${nameOf(ev.leader)} (${pointsText(ev.points)})` : '🏁 Stagione conclusa';
    default:
      return '';
  }
}

export function chronicleNotification(events, nameOf) {
  if (!events || events.length === 0) return null;
  if (events.length === 1) {
    const ev = events[0];
    const titles = {
      round: `Turno ${ev.round} al via`,
      roundEnd: `Turno ${ev.round} concluso`,
      leader: 'Cambio in testa',
      streak: 'Serie di vittorie',
      withdrawal: 'Ritiro dal torneo',
      end: 'Stagione conclusa',
    };
    return { title: `Cronaca · ${titles[ev.kind] ?? 'Novità'}`, body: chronicleLine(ev, nameOf), hash: '#/cronaca', tag: 'cronaca' };
  }
  const lines = events.slice(0, MAX_LINES).map((e) => chronicleLine(e, nameOf)).filter(Boolean);
  if (events.length > MAX_LINES) lines.push(`e altre ${events.length - MAX_LINES}`);
  return { title: 'Novità nella cronaca', body: lines.join('\n'), hash: '#/cronaca', tag: 'cronaca' };
}

// ---- Web Push ----

const b64u = (b) => Buffer.from(b).toString('base64url');
const unb64u = (s) => Buffer.from(s, 'base64url');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

// The VAPID key pair from the private key (32 bytes, base64url, as `web-push generate-vapid-keys`)
export function vapidKeys(privateB64) {
  const d = unb64u(privateB64.trim());
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(Buffer.concat([Buffer.alloc(Math.max(0, 32 - d.length)), d]));
  const pub = ecdh.getPublicKey();
  const key = crypto.createPrivateKey({
    key: { kty: 'EC', crv: 'P-256', d: b64u(ecdh.getPrivateKey()), x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) },
    format: 'jwk',
  });
  return { publicKey: b64u(pub), key };
}

// RFC 8292: the Authorization header, a JWT signed for the push service's origin
export function vapidHeader(endpoint, vapid, subject, now = Date.now()) {
  const enc = (o) => b64u(JSON.stringify(o));
  const unsigned = `${enc({ typ: 'JWT', alg: 'ES256' })}.${enc({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })}`;
  const sig = crypto.sign('sha256', Buffer.from(unsigned), { key: vapid.key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${unsigned}.${b64u(sig)}, k=${vapid.publicKey}`;
}

// RFC 8291 (aes128gcm): the payload as only that browser can read it. salt and the sender's key pair
// can be given, for the tests.
export function encryptPayload(text, p256dhB64, authB64, { salt = crypto.randomBytes(16), ecdh } = {}) {
  const uaPublic = unb64u(p256dhB64);
  const authSecret = unb64u(authB64);
  const as = ecdh ?? crypto.createECDH('prime256v1');
  if (!ecdh) as.generateKeys();
  const asPublic = as.getPublicKey();
  const shared = as.computeSecret(uaPublic);
  const ikm = hmac(hmac(authSecret, shared), Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01', 'binary')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01', 'binary')).subarray(0, 12);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(text, 'utf8'), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

// Sends one notification. 'gone' when the push service says the subscription no longer exists
export async function sendPush(sub, payload, vapid, subject) {
  if (!PUSH_ENDPOINT.test(sub.endpoint)) return 'gone';
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: vapidHeader(sub.endpoint, vapid, subject),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(6 * 3600),
      // high: Android delivers it at once. With normal a phone lying idle (Doze) kept it until it
      // woke, and the notification arrived only when the app was opened
      Urgency: 'high',
    },
    body: encryptPayload(JSON.stringify(payload), sub.p256dh, sub.auth),
    signal: AbortSignal.timeout(20000),
  });
  if (res.status === 404 || res.status === 410) return 'gone';
  if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return 'sent';
}

// ---- Turni con scadenza: the organizer's notification ----
// When the round in progress is past its end (src/lib/roundDeadline.ts), the organizer gets one
// notification on the devices switched on from the organizer area (tournaments/<id>/private/
// organizerPush, readable only by the organizer and by this run): the next round can be created.

const byRound = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
// As src/lib/roundDeadline.ts MAX_OPEN_GAMES: nobody plays more games than this at once
const MAX_OPEN_GAMES = 2;

// The same rule as src/lib/roundDeadline.ts expiredRound (a test checks they agree): the round with
// the highest number that has a challenge is past its end, and a round after it has none yet. The
// tournament as read from Firestore; games: its game documents; states: fresh from Lichess, by id.
export function expiredRoundOf(tournament, games, states, now, idOf) {
  if (!(typeof tournament?.roundDays === 'number' && tournament.roundDays > 0)) return null;
  const names = new Set([...(tournament.schedule ?? []).map((m) => String(m.round)), ...games.map((g) => String(g.round))]);
  const rounds = [...names].sort(byRound).map((round) => ({ round, created: games.filter((g) => String(g.round) === round && g.url).length }));
  const started = rounds.filter((r) => r.created > 0);
  const current = started[started.length - 1];
  if (!current) return null;
  const end = (tournament.roundEnds ?? []).find((e) => e && e.round === current.round)?.at;
  if (typeof end !== 'number' || now < end) return null;
  const next = rounds.find((r) => byRound(r.round, current.round) > 0 && r.created === 0);
  if (!next) return null;
  const isOpen = (g) => {
    // a result decided by the organizer (src/lib/decisions.ts) ends the game, also when open on Lichess
    if (!g.url || g.decision) return false;
    const id = idOf(g.url);
    return !isFinal((id && states[id]) || g.lichess);
  };
  const pair = (g) => ({ white: g.white, black: g.black });
  // The next round waits (src/lib/roundDeadline.ts roundWait): 'final', one of the last rounds of the
  // calendar, for every game of the rounds before; 'busy', for the games of its players who already
  // have MAX_OPEN_GAMES open
  const earlier = games.filter((g) => byRound(g.round, next.round) < 0 && isOpen(g)).sort((a, b) => byRound(a.round, b.round));
  const finalRounds = typeof tournament.finalRoundsWait === 'number' && tournament.finalRoundsWait > 0 ? Math.floor(tournament.finalRoundsWait) : 0;
  const lower = (h) => String(h).toLowerCase();
  let waitReason;
  let waitFor = [];
  if (earlier.length > 0 && finalRounds > 0 && rounds.slice(-finalRounds).some((r) => r.round === next.round)) {
    waitReason = 'final';
    waitFor = earlier;
  } else if (earlier.length > 0) {
    const pairings = (tournament.schedule ?? []).filter((m) => String(m.round) === next.round);
    const players = pairings.length > 0 ? new Set(pairings.flatMap((m) => [lower(m.white), lower(m.black)])) : null;
    const count = new Map();
    earlier.forEach((g) => [g.white, g.black].forEach((h) => count.set(lower(h), (count.get(lower(h)) ?? 0) + 1)));
    const busy = new Set([...count].filter(([h, n]) => n >= MAX_OPEN_GAMES && (!players || players.has(h))).map(([h]) => h));
    if (busy.size > 0) {
      waitReason = 'busy';
      waitFor = earlier.filter((g) => busy.has(lower(g.white)) || busy.has(lower(g.black)));
    }
  }
  return {
    key: `${tournament.season ?? ''}|${current.round}|${end}`,
    round: current.round,
    next: next.round,
    end,
    open: games.filter((g) => String(g.round) === current.round && isOpen(g)).map(pair),
    waitFor: waitFor.map(pair),
    ...(waitReason ? { waitReason } : {}),
  };
}

// What to tell the organizer, from the round past its end and the keys already told (each sent once):
// - the next round can start: `key`; after a wait for the last games, said as the round being over
// - Ultime giornate, the next round waits: `key|attesa`, once
// null when it was all told already
export function organizerNews(item, told) {
  if (!item) return null;
  if (item.waitFor.length > 0) {
    const key = `${item.key}|attesa`;
    return told.includes(key) ? null : { key, kind: 'wait' };
  }
  if (told.includes(item.key)) return null;
  return { key: item.key, kind: told.includes(`${item.key}|attesa`) ? 'over' : 'expired' };
}

// ---- Partite troppo lunghe: the organizer's notification (src/lib/overdue.ts) ----

// The day in Italy and its midnight, as src/lib/roundDeadline.ts (a test checks they agree)
function romeParts(ms, withTime) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Rome',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    ...(withTime ? { hour: 'numeric', minute: 'numeric', hourCycle: 'h23' } : {}),
  }).formatToParts(new Date(ms));
  const get = (t) => Number(parts.find((p) => p.type === t)?.value);
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour'), min: get('minute') };
}
const romeOffset = (ms) => {
  const p = romeParts(ms, true);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min) - Math.floor(ms / 60000) * 60000;
};
function romeMidnight(y, m, d) {
  const utc = Date.UTC(y, m - 1, d);
  let t = utc - romeOffset(utc);
  t = utc - romeOffset(t);
  return t;
}
export function roundEndFrom(start, days) {
  const { y, m, d } = romeParts(start, false);
  return romeMidnight(y, m, d + days + 1);
}

// The games not over `overdueDays` days after the start of their round (its first challenge), as
// src/lib/overdue.ts overdueGames, each with the key it is told under once
export function overdueOf(tournament, games, states, now, idOf) {
  const days = typeof tournament?.overdueDays === 'number' && tournament.overdueDays > 0 ? Math.floor(tournament.overdueDays) : 0;
  if (days === 0) return [];
  const isOpen = (g) => {
    if (!g.url || g.decision) return false;
    const id = idOf(g.url);
    return !isFinal((id && states[id]) || g.lichess);
  };
  const startOf = (round) => {
    const times = games.filter((g) => String(g.round) === round && g.url).map((g) => Number(g.createdAt)).filter((t) => t > 0);
    return times.length > 0 ? Math.min(...times) : undefined;
  };
  return games
    .filter(isOpen)
    .flatMap((g) => {
      const start = startOf(String(g.round));
      if (start === undefined) return [];
      const limit = roundEndFrom(start, days);
      return now >= limit ? [{ round: String(g.round), white: g.white, black: g.black, limit, key: `ritardo|${tournament.season ?? ''}|${g.round}|${g.white}|${g.black}|${limit}` }] : [];
    })
    .sort((a, b) => byRound(a.round, b.round) || a.limit - b.limit);
}

// One notification for the games newly past the days allowed: the organizer needs the names to act
export function overdueNotification(items, days, nameOf) {
  const pairs = items.map((o) => `${nameOf(o.white)} – ${nameOf(o.black)} (Turno ${o.round})`);
  return {
    title: items.length === 1 ? `Partita oltre i ${days} giorni` : `${items.length} partite oltre i ${days} giorni`,
    body: `${pairs.join(', ')}. Senza un accordo, puoi registrare il risultato dall'area organizzatore.`,
    hash: '#admin',
    tag: 'ritardi',
  };
}

// ---- Sfide da rifare: the organizer's notification (src/lib/relink.ts staleLinks) ----

const DAY_MS = 86400000;
// Results decided by the organizer in the old way, on the Lichess state (src/lib/games.ts byOrganizer)
const BY_ORGANIZER = new Set(['decided', 'doubleLoss']);

// The games whose link must be made again, as src/lib/relink.ts staleLinks (a test checks they agree):
// a challenge not accepted `expiryDays` days after its creation (Lichess exports a game only once
// accepted), or a game Lichess voided. Each with the key it is told under once: its link, so a new
// link is a new game to watch.
export function staleLinksOf(games, states, expiryDays, now, idOf) {
  return games
    .filter((g) => g.url && !g.decision)
    .flatMap((g) => {
      const id = idOf(g.url);
      const s = BY_ORGANIZER.has(g.lichess?.status) ? g.lichess : (id && states[id]) || g.lichess;
      const item = { round: String(g.round), white: g.white, black: g.black, key: `link|${g.url}` };
      if (s && UNPLAYED.has(s.status)) return [{ ...item, kind: 'void' }];
      if (s) return [];
      const created = Number(g.createdAt) > 0 ? Number(g.createdAt) : now;
      const end = Number(g.expiresAt) > 0 ? Number(g.expiresAt) : created + expiryDays * DAY_MS;
      return now > end ? [{ ...item, kind: 'expired' }] : [];
    })
    .sort((a, b) => byRound(a.round, b.round));
}

// The days a challenge stays open, as the organizer area: its settings (private/organizer), else the
// default of config.json (src/lib/config.ts accepts 1 to 14)
export function expiryDaysOf(organizer, fallback) {
  const n = Number(organizer?.settings?.expiry);
  return Number.isInteger(n) && n >= 1 && n <= 14 ? n : fallback;
}

// One notification for the links newly to make again, with the names
export function staleLinksNotification(items, nameOf) {
  const pairs = items.map((o) => `${nameOf(o.white)} – ${nameOf(o.black)} (Turno ${o.round}, ${o.kind === 'expired' ? 'non accettata' : 'annullata'})`);
  return {
    title: items.length === 1 ? 'Sfida da rifare' : `${items.length} sfide da rifare`,
    body: `${pairs.join(', ')}. Dall'area organizzatore, 🔁 crea un nuovo link.`,
    hash: '#admin',
    tag: 'link',
  };
}

// ---- Fair play: Lichess account status (tosViolation / disabled) ----

// Objective Lichess account flags among active participants (excluding players already withdrawn).
// Each flag combination gets its own key so unchanged accounts never re-alert, while a later
// escalation (e.g. tosViolation -> disabled) alerts once.
export function flaggedAccountsOf(users, withdrawals = []) {
  if (!Array.isArray(users) || users.length === 0) return [];
  const left = new Set((withdrawals ?? []).map((w) => String(w?.handle ?? '').toLowerCase()).filter(Boolean));
  const seen = new Set();
  const out = [];
  for (const u of users) {
    const handle = String(u?.id || u?.username || '').toLowerCase();
    if (!handle || seen.has(handle) || left.has(handle)) continue;
    const tosViolation = u?.tosViolation === true;
    const disabled = u?.disabled === true;
    if (!tosViolation && !disabled) continue;
    seen.add(handle);
    const flags = `${tosViolation ? 'tos' : ''}${disabled ? 'closed' : ''}`;
    out.push({ handle, tosViolation, disabled, key: `account|${handle}|${flags}` });
  }
  return out.sort((a, b) => a.handle.localeCompare(b.handle));
}

export function flaggedAccountsNotification(items, nameOf) {
  const describe = (a) => {
    const reasons = [];
    if (a.tosViolation) reasons.push('violazione regole Lichess');
    if (a.disabled) reasons.push('account chiuso');
    return `${nameOf(a.handle)} (${reasons.join(', ')})`;
  };
  return {
    title: items.length === 1 ? 'Fair play: account segnalato da Lichess' : `Fair play: ${items.length} account segnalati da Lichess`,
    body: `${items.map(describe).join(', ')}. Verifica nell'area organizzatore.`,
    hash: '#admin',
    tag: 'fairplay',
  };
}

// Sends the organizer's notice to their devices (send: as sendPush, 'sent' or 'gone', or throws). Returns
// what to keep: the devices still subscribed (null: unchanged) and the keys told, the latest 100 (null: unchanged; the
// notice is told when a device got it, or when none could, all gone; with only failures it is tried
// again at the next run). With no device nothing is told, so a device switched on later still gets it.
export async function deliverOrganizerNotice(news, payload, told, subs, send) {
  // one key, or several (the overdue games told together)
  const keys = news.keys ?? [news.key];
  if (subs.length === 0) return { sent: 0, failed: 0, gone: 0, subs: null, told: null };
  let sent = 0;
  let failed = 0;
  const gone = [];
  for (const sub of subs) {
    try {
      if ((await send(sub, payload)) === 'gone') gone.push(sub.endpoint);
      else sent++;
    } catch (e) {
      failed++;
      console.warn(`Avviso all'organizzatore non inviato: ${e.message}`);
    }
  }
  return {
    sent,
    failed,
    gone: gone.length,
    subs: gone.length > 0 ? subs.filter((s) => !gone.includes(s.endpoint)) : null,
    told: sent > 0 || failed === 0 ? [...told, ...keys].slice(-100) : null,
  };
}

// "lunedì 7 dicembre": the last day of the round, as src/lib/roundDeadline.ts formatRoundEnd
export const formatRoundEnd = (end) =>
  new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(end - 1));

// The notification: it opens the organizer area, and does not replace the one of the moves
export function deadlineNotification(item, nameOf, kind = 'expired') {
  const names = (list) => list.map((g) => `${nameOf(g.white)} – ${nameOf(g.black)}`).join(', ');
  const base = { hash: '#admin', tag: 'turni' };
  if (kind === 'wait') {
    const what =
      item.waitReason === 'busy'
        ? `Il Turno ${item.next} parte quando chi ha già ${MAX_OPEN_GAMES} partite in corso ne chiude una.`
        : `Ultime giornate: il Turno ${item.next} parte quando ${
            item.waitFor.length === 1 ? "finisce l'ultima partita ancora in corso" : `finiscono le ${item.waitFor.length} partite ancora in corso`
          }.`;
    return { ...base, title: `Turno ${item.round} chiuso`, body: `Si è chiuso ${formatRoundEnd(item.end)}. ${what}` };
  }
  if (kind === 'over') {
    return { ...base, title: `Tocca al Turno ${item.next}`, body: `Ora si può partire: puoi creare il Turno ${item.next}.` };
  }
  const open = item.open.length === 0 ? 'Le sue partite sono tutte concluse.' : `${item.open.length === 1 ? 'Continua' : 'Continuano'}: ${names(item.open)}.`;
  return {
    ...base,
    title: `Turno ${item.round} scaduto`,
    body: `Si è chiuso ${formatRoundEnd(item.end)}: puoi creare il Turno ${item.next}. ${open}`,
  };
}
