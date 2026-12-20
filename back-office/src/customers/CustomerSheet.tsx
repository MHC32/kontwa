import { useState } from 'react'
import { Link } from 'react-router'
import { useHasRight } from '../auth/rights'
import { useMe } from '../auth/session'
import { NewCardSheet } from '../cards/CardSheet'
import { PlasticCard } from '../cards/PlasticCard'
import { formatAmount, formatDate, formatDateTime, formatHtg, formatPhone, formatWhole, plural } from '../lib/format'
import { toast } from '../lib/toast'
import { Button, linkClass } from '../ui/Button'
import { Field, fieldClass } from '../ui/fields'
import { Alert, Loading } from '../ui/messages'
import { Sheet, SheetForm } from '../ui/Sheet'
import { type CustomerDetail, missing, type Progress, useCustomer, useSaveCustomer } from './customers'

type FormProps = { customer?: CustomerDetail; onClose: () => void; onSaved: (id: number) => void }

/** Without a customer, creates one. */
export function CustomerForm({ customer, onClose, onSaved }: FormProps) {
  const [form, setForm] = useState({ fullName: customer?.fullName ?? '', phone: customer?.phone ?? '', note: customer?.note ?? '' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = useSaveCustomer(customer?.id)
  return (
    <Sheet title={customer ? 'Modifier le client' : 'Nouveau client'} onClose={onClose}>
      <SheetForm
        onSubmit={() =>
          !save.isPending &&
          save.mutate(
            { ...form, fullName: form.fullName.trim() },
            {
              onSuccess: ({ id }) => {
                toast(customer ? 'Client enregistré' : 'Client ajouté')
                onSaved(id)
              },
            },
          )
        }
        footer={
          <Button type="submit" variant="main" pending={save.isPending} className="flex-1">
            {customer ? 'Enregistrer' : 'Ajouter'}
          </Button>
        }
      >
        {save.error && <Alert>{save.error.message}</Alert>}
        <Field label="Nom">
          <input required maxLength={60} value={form.fullName} onChange={(e) => set({ fullName: e.target.value })} className={fieldClass} />
        </Field>
        <Field label="Téléphone (facultatif)" hint="Pour retrouver le client à la caisse, même sans sa carte.">
          <input type="tel" maxLength={30} value={form.phone} onChange={(e) => set({ phone: e.target.value })} className={fieldClass} />
        </Field>
        <Field label="Note (facultatif)">
          <input maxLength={200} value={form.note} onChange={(e) => set({ note: e.target.value })} className={fieldClass} />
        </Field>
      </SheetForm>
    </Sheet>
  )
}

export function CustomerSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const customer = useCustomer(id)
  const [step, setStep] = useState<'edit' | 'card' | null>(null)
  const mayChange = useHasRight('customers')
  const back = () => setStep(null)
  const c = customer.data
  if (!c) {
    return (
      <Sheet title="Client" onClose={onClose}>
        <div className="p-7">{customer.error ? <Alert>{customer.error.message}</Alert> : <Loading>Chargement du client…</Loading>}</div>
      </Sheet>
    )
  }
  // Each step has its own key: a dialog that closes must not take the next one with it.
  if (step === 'edit') return <CustomerForm key="edit" customer={c} onClose={back} onSaved={back} />
  if (step === 'card') return <NewCardSheet key="card" customer={c} onClose={back} />
  return (
    <Sheet
      key="detail"
      title={c.fullName}
      onClose={onClose}
      top={
        <p className="mt-1 text-on-soft">
          Client nº {c.number}, depuis le {formatDate(c.createdAt)}
        </p>
      }
    >
      <div className="flex flex-col gap-7 px-7 py-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <p>
            {c.phone ? (
              <a href={`tel:${c.phone}`} className={linkClass}>
                {formatPhone(c.phone)}
              </a>
            ) : (
              <span className="text-muted">Sans téléphone</span>
            )}
            {c.note && <span className="block text-muted">{c.note}</span>}
          </p>
          {mayChange && <Button onClick={() => setStep('edit')}>Modifier</Button>}
        </div>
        <p>
          <strong className="block font-display text-[2rem] tabular-nums leading-tight">{formatHtg(c.spentCents)}</strong>
          <span className="text-muted">{c.saleCount ? `en ${plural(c.saleCount, 'achat')}` : 'Aucun achat pour l’instant'}</span>
        </p>
        {c.card ? (
          <Link to={`/cartes/${c.card.id}`} aria-label={`Ouvrir la carte de ${c.fullName}`} className="block rounded-[18px]">
            <PlasticCard card={{ ...c.card, holderName: c.fullName, customerNumber: c.number }} />
            <span className="mt-3 flex items-baseline justify-between gap-3 px-1">
              <span className="text-muted">Solde</span>
              <strong className="font-display text-lg tabular-nums">{formatHtg(c.card.balanceCents)}</strong>
            </span>
          </Link>
        ) : (
          <TowardsCard progress={c.progress} onGive={mayChange ? () => setStep('card') : undefined} />
        )}
        <Purchases tickets={c.tickets} />
      </div>
    </Sheet>
  )
}

function TowardsCard({ progress: p, onGive }: { progress: Progress; onGive: (() => void) | undefined }) {
  return (
    <section>
      <h3 className="font-bold font-display text-xl">Sa carte</h3>
      <p className="mt-1 text-muted">
        {p.earned ? (p.rule === 'free' ? 'Ce client n’a pas encore de carte.' : 'Carte gagnée : il reste à la donner.') : missing(p)}
      </p>
      {p.target !== null && !p.earned && (
        <div className="mt-3">
          <progress
            aria-label="Vers la carte"
            value={p.done}
            max={p.target}
            className="block h-3 w-full appearance-none overflow-hidden rounded-full [&::-moz-progress-bar]:bg-bar [&::-webkit-progress-bar]:bg-border [&::-webkit-progress-value]:bg-bar"
          />
          <p className="mt-1.5 text-right text-muted text-sm tabular-nums">
            {p.rule === 'amount' ? `${formatWhole(p.done)} sur ${formatWhole(p.target)} HTG` : `${p.done} sur ${p.target}`}
          </p>
        </div>
      )}
      {onGive && (
        <Button variant={p.earned ? 'main' : 'line'} onClick={onGive} className="mt-4">
          {p.earned ? 'Donner une carte' : 'Offrir une carte quand même'}
        </Button>
      )}
    </section>
  )
}

function Purchases({ tickets }: { tickets: CustomerDetail['tickets'] }) {
  const here = useMe().data?.store.id
  if (!tickets.length) return null
  return (
    <section>
      <h3 className="font-bold font-display text-xl">Derniers achats</h3>
      <ul className="mt-2">
        {tickets.map((t) => (
          <li key={t.id} className="flex justify-between gap-4 border-border border-b py-3">
            <span className="min-w-0">
              {/* A ticket opens in the shop that made it. */}
              {t.storeId === here ? (
                <Link to={`/tickets/${t.id}`} className={linkClass}>
                  {t.code}
                </Link>
              ) : (
                <strong>{t.code}</strong>
              )}
              <span className="block text-muted text-sm">
                {formatDateTime(t.createdAt)}, {t.storeName}
              </span>
            </span>
            <span className={`whitespace-nowrap text-right tabular-nums ${t.status === 'cancelled' ? 'text-muted line-through' : 'font-bold'}`}>
              {formatAmount(t.kind === 'refund' ? -t.totalCents : t.totalCents)}
              {t.kind === 'refund' && <span className="block font-normal text-muted text-sm">Remboursé</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
