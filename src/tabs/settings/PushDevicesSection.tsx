import React, { useEffect, useState } from 'react';
import { subscribeToSyncStatus } from '../../firebaseService';
import type { SyncStatus } from '../../lib/syncHealth';
import { pushDevicesText } from '../../lib/pushDevices';

// The notifications of the moves on the public page: how many devices get them, only the number
// (lib/pushDevices.ts). Who they are is not known: «Avvisami» asks for no name.
export function PushDevicesSection() {
  const [status, setStatus] = useState<SyncStatus | null | undefined>(undefined);
  useEffect(() => subscribeToSyncStatus(setStatus), []);
  if (status === undefined) return <p className="note note-flush">Lettura…</p>;
  return (
    <>
      <p className="note-flush">
        <strong>{pushDevicesText(status, Date.now())}</strong>
      </p>
      <p className="note">
        Chi ha acceso «Avvisami» nel tab Partite. Si contano i dispositivi, non le persone: telefono e computer della
        stessa persona fanno due. Chi le spegne dal sito esce subito; chi le blocca dalle impostazioni del telefono esce al
        primo avviso che non arriva. L'iscrizione è anonima: chi siano non si sa.
      </p>
    </>
  );
}
