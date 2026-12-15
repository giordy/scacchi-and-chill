import React, { useEffect, useState } from 'react';
import { subscribeToSyncStatus } from '../../firebaseService';
import type { SyncStatus } from '../../lib/syncHealth';
import { cronacaPushDevicesText, pushDevicesText } from '../../lib/pushDevices';

// Public push notifications (Partite moves + Cronaca highlights): how many devices get them, only
// the numbers (lib/pushDevices.ts). Who they are is not known: «Avvisami» asks for no name.
export function PushDevicesSection() {
  const [status, setStatus] = useState<SyncStatus | null | undefined>(undefined);
  useEffect(() => subscribeToSyncStatus(setStatus), []);
  if (status === undefined) return <p className="note note-flush">Lettura…</p>;
  const now = Date.now();
  return (
    <>
      <p className="note-flush">
        <strong>Partite:</strong> {pushDevicesText(status, now)}
      </p>
      <p className="note-flush">
        <strong>Cronaca:</strong> {cronacaPushDevicesText(status, now)}
      </p>
      <p className="note">
        Chi ha acceso «Avvisami» nel tab Partite o Cronaca. Si contano i dispositivi, non le persone: telefono e computer della
        stessa persona fanno due (e chi attiva entrambi i canali conta in entrambi). Chi le spegne dal sito esce subito; chi le
        blocca dalle impostazioni del telefono esce al primo avviso che non arriva. L'iscrizione è anonima: chi siano non si sa.
      </p>
    </>
  );
}
