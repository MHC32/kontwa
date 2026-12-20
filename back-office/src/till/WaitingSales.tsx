import { CloudOff } from 'lucide-react'
import { useState } from 'react'
import { formatDateTime, formatHtg, plural } from '../lib/format'
import { Button, linkClass } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { Sheet } from '../ui/Sheet'
import { forget, offlineCode, useSendWaiting, useWaiting, type Waiting } from './offline'

/** Says how many sales are still only on this device. Nothing at all when everything has been sent. */
export function WaitingSales({ storeId }: { storeId: number }) {
  const waiting = useWaiting(storeId)
  const send = useSendWaiting(storeId)
  const [open, setOpen] = useState(false)
  const [erasing, setErasing] = useState<Waiting | null>(null)
  const refused = waiting.filter((w) => w.refused).length
  if (!waiting.length) return null
  return (
    <>
      <div role="status">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-3 flex w-full items-center gap-3 rounded-[14px] bg-warning-soft p-4 text-left font-semibold text-warning"
        >
          <CloudOff className="size-6 shrink-0" aria-hidden="true" />
          <span>
            {refused > 0
              ? `${plural(refused, 'vente')} à vérifier.`
              : `${plural(waiting.length, 'vente')} sur cet appareil. ${waiting.length > 1 ? 'Elles partiront' : 'Elle partira'} dès que le réseau revient.`}
          </span>
        </button>
      </div>
      {open && (
        <Sheet title="Ventes à envoyer" onClose={() => setOpen(false)}>
          <div className="flex flex-col gap-5 px-7 py-6">
            <p className="text-muted">Ces ventes ont été faites sans connexion. N’effacez pas les données du navigateur avant leur départ.</p>
            <ul>
              {waiting.map((w) => (
                <li key={w.body.clientId} className="border-border border-b py-3">
                  <span className="flex justify-between gap-4 font-semibold tabular-nums">
                    {offlineCode(w.body.clientId)}
                    <span>{formatHtg(w.body.offline.totalCents)}</span>
                  </span>
                  <span className="text-muted text-sm">
                    {formatDateTime(w.body.offline.soldAt)}, {plural(w.body.items.length, 'article')}
                  </span>
                  {w.refused && (
                    <p className="mt-1 text-danger">
                      {w.refused}.{' '}
                      <button type="button" onClick={() => setErasing(w)} className={linkClass}>
                        Retirer de la liste
                      </button>
                    </p>
                  )}
                </li>
              ))}
            </ul>
            <Button onClick={send}>Essayer maintenant</Button>
          </div>
        </Sheet>
      )}
      {erasing && (
        <Modal
          title="Retirer cette vente ?"
          confirm="Retirer"
          danger
          ready
          pending={false}
          error={null}
          onClose={() => setErasing(null)}
          onSubmit={() => {
            forget(erasing.body.clientId)
            setErasing(null)
          }}
        >
          <p className="mt-2 text-muted">
            Elle ne sera jamais enregistrée : ni dans la caisse, ni dans le stock. Refaites-la d’abord à la main, pour{' '}
            {formatHtg(erasing.body.offline.totalCents)}.
          </p>
        </Modal>
      )}
    </>
  )
}
