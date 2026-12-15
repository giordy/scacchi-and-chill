// How many devices get the notifications of the moves (the public page's «Avvisami», lib/push.ts),
// as the organizer area says it. Only the number: the subscriptions are anonymous and the site never
// reads them; the GitHub Action counts them at each run (scripts/sync-results.mjs, private/syncStatus).
import { SyncStatus } from './syncHealth';
import { agoLabel } from './presence';

const countLabel = (n: number) =>
  n === 0 ? 'Nessun dispositivo iscritto' : n === 1 ? '1 dispositivo iscritto' : `${n} dispositivi iscritti`;

const whenLabel = (status: SyncStatus | null | undefined, now: number) => {
  const at = status?.pushDevicesAt ? Date.parse(status.pushDevicesAt) : NaN;
  return Number.isFinite(at) ? ` (contati ${agoLabel(at, now)})` : '';
};

export function pushDevicesText(status: SyncStatus | null | undefined, now: number): string {
  const n = status?.pushDevices;
  if (n === undefined) {
    return "Il numero lo scrive la sincronizzazione automatica a ogni giro, quando le notifiche sono configurate (il secret VAPID_PRIVATE_KEY): finora non c'è.";
  }
  return `${countLabel(n)}${whenLabel(status, now)}.`;
}

export function cronacaPushDevicesText(status: SyncStatus | null | undefined, now: number): string {
  const n = status?.cronacaPushDevices;
  if (n === undefined) return 'Non ancora contati.';
  return `${countLabel(n)}${whenLabel(status, now)}.`;
}
