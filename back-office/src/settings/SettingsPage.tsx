import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useMe } from '../auth/session'
import { formatHtg } from '../lib/format'
import { Badge, Field, fieldClass } from '../ui/fields'
import { MethodDialog, NewMethodDialog, RULES } from './MethodDialogs'
import { type StoreMethod, useReceipt, useSaveReceipt, useStoreMethods } from './settings'

const KIND_LABEL: Record<StoreMethod['kind'], string> = { cash: 'Espèces', card: 'Carte', mobile: 'Paiement mobile', other: 'Autre' }

export function SettingsPage() {
  const receipt = useReceipt()
  return (
    <section>
      <h1 className="font-semibold text-3xl">Réglages</h1>
      <div className="mt-8 grid max-w-5xl grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <PaymentMethods />
        <section aria-labelledby="receipt-title" className="rounded-2xl border border-border p-6">
          <h2 id="receipt-title" className="font-semibold text-lg">
            Reçu
          </h2>
          {receipt.data ? <ReceiptForm saved={receipt.data.footer} /> : <Loading error={receipt.error} />}
        </section>
      </div>
    </section>
  )
}

function Loading({ error }: { error: Error | null }) {
  return error ? (
    <p role="alert" className="mt-5 rounded-lg bg-danger-soft p-3 text-danger text-sm">
      {error.message}
    </p>
  ) : (
    <p role="status" className="mt-5 text-muted text-sm">
      Chargement…
    </p>
  )
}

function PaymentMethods() {
  const methods = useStoreMethods()
  const [open, setOpen] = useState<StoreMethod | 'new' | null>(null)
  const close = () => setOpen(null)
  return (
    <section aria-labelledby="methods-title" className="rounded-2xl border border-border p-6">
      <header className="flex items-center justify-between gap-4">
        <h2 id="methods-title" className="font-semibold text-lg">
          Moyens de paiement
        </h2>
        <button type="button" onClick={() => setOpen('new')} className="flex items-center gap-1.5 font-medium text-primary text-sm hover:underline">
          <Plus className="size-4" aria-hidden="true" />
          Ajouter
        </button>
      </header>
      {!methods.data && <Loading error={methods.error} />}
      <ul className="mt-3 divide-y divide-border">
        {methods.data?.paymentMethods.map((m) => (
          <li key={m.id} className="flex items-center justify-between gap-4 py-4 text-sm">
            <div>
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {m.name}
                {!m.active && <Badge tone="muted">Désactivé</Badge>}
              </p>
              <p className="mt-1 text-muted text-xs">
                {m.kind !== 'cash'
                  ? KIND_LABEL[m.kind]
                  : m.roundingStepCents
                    ? `Arrondi à ${m.roundingStepCents / 100} HTG, ${RULES[m.roundingRule].toLowerCase()}`
                    : 'Sans arrondi'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(m)}
              aria-label={`Modifier ${m.name}`}
              className="shrink-0 font-medium text-primary hover:underline"
            >
              Modifier
            </button>
          </li>
        ))}
      </ul>
      {open === 'new' && <NewMethodDialog onClose={close} />}
      {open && open !== 'new' && <MethodDialog method={open} onClose={close} />}
    </section>
  )
}

function ReceiptForm({ saved }: { saved: string }) {
  const [footer, setFooter] = useState(saved)
  const save = useSaveReceipt()
  const store = useMe().data?.store.name
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (!save.isPending) save.mutate(footer.trim())
      }}
      className="mt-5 flex flex-col gap-5"
    >
      <Field label="Message en bas du reçu" hint={`${footer.length} / 200 caractères`}>
        <textarea
          rows={3}
          maxLength={200}
          value={footer}
          onChange={(e) => {
            setFooter(e.target.value)
            save.reset()
          }}
          className={`${fieldClass} block resize-y`}
        />
      </Field>
      <figure>
        <figcaption className="text-muted text-xs">Aperçu</figcaption>
        {/* Paper is white in both themes. */}
        <div className="mx-auto mt-2 max-w-64 bg-white px-5 py-6 text-center font-mono text-neutral-900 text-xs shadow-md">
          <p className="font-bold">{store}</p>
          <p className="my-3 flex justify-between border-neutral-400 border-y border-dashed py-3">
            <span>2 × Article</span>
            <span>{formatHtg(25_000)}</span>
          </p>
          <p className="whitespace-pre-line break-words">{footer}</p>
        </div>
      </figure>
      {save.isError && (
        <p role="alert" className="rounded-lg bg-danger-soft p-3 text-danger text-sm">
          {save.error.message}
        </p>
      )}
      <div className="flex items-center gap-4">
        <button
          type="submit"
          disabled={save.isPending || footer.trim() === saved}
          className="rounded-lg bg-primary px-6 py-3 font-medium text-sm text-white hover:bg-primary-hover disabled:opacity-50"
        >
          {save.isPending ? 'Envoi…' : 'Enregistrer'}
        </button>
        <p role="status" className="text-sm text-success">
          {save.isSuccess && 'Message enregistré.'}
        </p>
      </div>
    </form>
  )
}
