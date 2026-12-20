import { useState } from 'react'
import { formatDateTime } from '../lib/format'
import { toast } from '../lib/toast'
import { linkClass } from '../ui/Button'
import { Check, Field, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { Alert, Loading } from '../ui/messages'
import { type Device, useDevices, useSaveDevice } from './settings'

export function Devices() {
  const { data, error } = useDevices()
  const [open, setOpen] = useState<Device | null>(null)
  if (!data) return error ? <Alert>{error.message}</Alert> : <Loading>Chargement…</Loading>
  return (
    <>
      <ul>
        {data.devices.map((d) => (
          <li key={d.id} className="flex items-center justify-between gap-5 border-border border-b py-3.5 first:pt-0">
            <p className="min-w-0">
              <strong>{d.name}</strong>
              {d.blocked && <span className="ml-2 font-semibold text-danger">Bloquée</span>}
              <span className="block text-muted">
                {d.lastSeenAt ? `Dernier PIN le ${formatDateTime(d.lastSeenAt)}` : 'Jamais utilisée'}, installée par {d.installedBy}
              </span>
            </p>
            <button type="button" onClick={() => setOpen(d)} aria-label={`Modifier ${d.name}`} className={linkClass}>
              Modifier
            </button>
          </li>
        ))}
      </ul>
      <p className={data.devices.length ? 'mt-5 text-muted' : 'text-muted'}>
        Pour en installer une, ouvrez{' '}
        <a href="/caisse/" className={linkClass}>
          la caisse
        </a>{' '}
        sur le téléphone ou la tablette du comptoir.
      </p>
      {open && <DeviceDialog device={open} onClose={() => setOpen(null)} />}
    </>
  )
}

function DeviceDialog({ device, onClose }: { device: Device; onClose: () => void }) {
  const [name, setName] = useState(device.name)
  const [blocked, setBlocked] = useState(device.blocked)
  const save = useSaveDevice(device.id)
  return (
    <Modal
      title={`Modifier ${device.name}`}
      confirm="Enregistrer"
      ready={name.trim() !== ''}
      pending={save.isPending}
      error={save.error}
      onClose={onClose}
      onSubmit={() =>
        save.mutate(
          { name: name.trim(), blocked },
          {
            onSuccess: () => {
              toast(blocked && !device.blocked ? 'Caisse bloquée' : 'Caisse enregistrée')
              onClose()
            },
          },
        )
      }
    >
      <div className="mt-5 grid gap-5">
        <Field label="Nom">
          <input maxLength={40} value={name} onChange={(e) => setName(e.target.value)} className={fieldClass} />
        </Field>
        <Check label="Bloquer cette caisse" checked={blocked} onChange={setBlocked} />
        {blocked && <p className="text-muted">Elle ne vend plus, même si quelqu’un connaît un PIN. Vous pourrez la débloquer ici.</p>}
      </div>
    </Modal>
  )
}
