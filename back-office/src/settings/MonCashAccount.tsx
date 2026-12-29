import { type FormEvent, useState } from 'react'
import { formatTime } from '../lib/format'
import { toast } from '../lib/toast'
import { Button, linkClass } from '../ui/Button'
import { Field, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { Alert, Loading } from '../ui/messages'
import { type MonCashAccount as Account, type MonCashKeys, useCutMonCash, useMonCash, useSaveMonCash } from './settings'

const day = new Intl.DateTimeFormat('fr-HT', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Port-au-Prince' })

/** The keys of the owner's MonCash merchant space. The secret is typed once and never shown again: only its end. */
export function MonCashAccount() {
  const { data, error } = useMonCash()
  const [changing, setChanging] = useState(false)
  if (!data) return error ? <Alert>{error.message}</Alert> : <Loading>Chargement…</Loading>
  if (data.connected && !changing) return <Connected account={data} onChange={() => setChanging(true)} />
  return <KeysForm onSaved={() => setChanging(false)} />
}

function Connected({ account, onChange }: { account: Extract<Account, { connected: true }>; onChange: () => void }) {
  const [cutting, setCutting] = useState(false)
  const cut = useCutMonCash()
  return (
    <div className="grid gap-4">
      <p className="grid gap-1">
        <b>Branché, {account.mode === 'live' ? 'paiements réels' : 'mode essai'}</b>
        <small className="text-muted">
          Clé secrète enregistrée, se termine par …{account.secretEnd}. Vérifiée par MonCash le {day.format(new Date(account.verifiedAt))} à{' '}
          {formatTime(account.verifiedAt)}.
        </small>
      </p>
      <div className="flex flex-wrap items-center gap-5">
        {/* Only opens the form: the account in place keeps working until MonCash accepts the new keys. */}
        <Button onClick={onChange}>Changer les clés</Button>
        <button type="button" className={linkClass} onClick={() => setCutting(true)}>
          Couper MonCash
        </button>
      </div>
      {cutting && (
        <Modal
          title="Couper MonCash ?"
          confirm="Couper"
          danger
          ready
          pending={cut.isPending}
          error={cut.error}
          onClose={() => setCutting(false)}
          onSubmit={() =>
            cut.mutate(undefined, {
              onSuccess: () => {
                setCutting(false)
                toast('MonCash est coupé')
              },
            })
          }
        >
          <p className="mt-3">Le bouton MonCash disparaît de la caisse. Les ventes déjà payées ne changent pas. Vos clés sont effacées.</p>
        </Modal>
      )}
    </div>
  )
}

function KeysForm({ onSaved }: { onSaved: () => void }) {
  const [clientId, setClientId] = useState('')
  const [secret, setSecret] = useState('')
  const [mode, setMode] = useState<MonCashKeys['mode']>('sandbox')
  const save = useSaveMonCash()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (save.isPending) return
    save.mutate(
      { clientId: clientId.trim(), clientSecret: secret.trim(), mode },
      {
        onSuccess: () => {
          setSecret('') // and the request forgets it too (gcTime: 0)
          onSaved()
          toast('MonCash est branché')
        },
      },
    )
  }
  return (
    <form onSubmit={submit} className="grid gap-5">
      <p>Dans votre espace marchand MonCash, ouvrez « API » et copiez les deux clés. Sans compte marchand, demandez-en un à Digicel.</p>
      <Field label="Client ID">
        <input
          required
          maxLength={200}
          autoComplete="off"
          spellCheck={false}
          placeholder="ex. 7f3c…"
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          className={fieldClass}
        />
      </Field>
      <Field label="Clé secrète">
        <input
          required
          type="password"
          maxLength={500}
          autoComplete="off"
          placeholder="Collée une fois, jamais réaffichée"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          className={fieldClass}
        />
      </Field>
      <Field label="Mode">
        <select value={mode} onChange={(e) => setMode(e.target.value === 'live' ? 'live' : 'sandbox')} className={fieldClass}>
          <option value="sandbox">Essai, sans vrai argent</option>
          <option value="live">Paiements réels</option>
        </select>
      </Field>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" variant="main" pending={save.isPending} disabled={!clientId.trim() || !secret.trim()}>
          Vérifier et enregistrer
        </Button>
        {save.isError && (
          <small role="status" className="text-danger">
            {save.error.message}
          </small>
        )}
      </div>
    </form>
  )
}
