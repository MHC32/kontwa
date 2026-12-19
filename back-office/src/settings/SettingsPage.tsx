import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useMe } from '../auth/session'
import { Receipt, ReceiptLine, ReceiptPrinter, ReceiptRule } from '../receipt/Receipt'
import { AppearancePicker } from '../ui/AppearancePicker'
import { Button, linkClass } from '../ui/Button'
import { Badge, Field, fieldClass } from '../ui/fields'
import { Alert, Loading } from '../ui/messages'
import { MethodDialog, NewMethodDialog, RULES } from './MethodDialogs'
import { type StoreMethod, useReceipt, useSaveReceipt, useStoreMethods } from './settings'

const KIND_LABEL: Record<StoreMethod['kind'], string> = { cash: 'Espèces', card: 'Carte', mobile: 'Paiement mobile', other: 'Autre' }

export function SettingsPage() {
  const receipt = useReceipt()
  return (
    <section>
      <h1 className="text-[clamp(2rem,3.3vw,2.9rem)] leading-[1.1]">Réglages</h1>
      <div className="mt-8 grid max-w-5xl grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <section aria-labelledby="look-title" className="rounded-[14px] border border-border bg-surface p-6 lg:col-span-2">
          <h2 id="look-title" className="text-[22px]">
            Apparence
          </h2>
          <p className="mt-1 mb-5 text-muted">Pour vous seulement, sur cet appareil.</p>
          <AppearancePicker />
        </section>
        <PaymentMethods />
        <section aria-labelledby="receipt-title" className="rounded-[14px] border border-border bg-surface p-6">
          <h2 id="receipt-title" className="text-[22px]">
            Reçu
          </h2>
          {receipt.data ? <ReceiptForm saved={receipt.data.footer} /> : <Waiting error={receipt.error} />}
        </section>
      </div>
    </section>
  )
}

function Waiting({ error }: { error: Error | null }) {
  return error ? <Alert className="mt-5">{error.message}</Alert> : <Loading className="mt-5">Chargement…</Loading>
}

function PaymentMethods() {
  const methods = useStoreMethods()
  const [open, setOpen] = useState<StoreMethod | 'new' | null>(null)
  const close = () => setOpen(null)
  return (
    <section aria-labelledby="methods-title" className="rounded-[14px] border border-border bg-surface p-6">
      <header className="flex items-center justify-between gap-4">
        <h2 id="methods-title" className="text-[22px]">
          Moyens de paiement
        </h2>
        <button type="button" onClick={() => setOpen('new')} className="flex items-center gap-1.5 font-medium text-link text-sm hover:underline">
          <Plus className="size-4" aria-hidden="true" />
          Ajouter
        </button>
      </header>
      {!methods.data && <Waiting error={methods.error} />}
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
            <button type="button" onClick={() => setOpen(m)} aria-label={`Modifier ${m.name}`} className={`${linkClass} shrink-0`}>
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
  const store = useMe().data?.store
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
        <div className="mx-auto mt-2 max-w-72">
          <ReceiptPrinter>
            <Receipt store={store?.name ?? ''} detail={store?.address ?? ''} className="text-[13px]">
              <ReceiptRule />
              <dl>
                <ReceiptLine label="2 × Article" value="250,00" />
              </dl>
              <ReceiptRule />
              <p className="whitespace-pre-line break-words text-center">{footer}</p>
            </Receipt>
          </ReceiptPrinter>
        </div>
      </figure>
      {save.isError && <Alert>{save.error.message}</Alert>}
      <div className="flex items-center gap-4">
        <Button type="submit" pending={save.isPending} disabled={footer.trim() === saved} variant="main">
          Enregistrer
        </Button>
        <p role="status" className="text-sm text-success">
          {save.isSuccess && 'Message enregistré.'}
        </p>
      </div>
    </form>
  )
}
