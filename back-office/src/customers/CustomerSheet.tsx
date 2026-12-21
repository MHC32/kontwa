import { useState } from 'react'
import { Link } from 'react-router'
import { useHasRight } from '../auth/rights'
import { useMe } from '../auth/session'
import { NewCardSheet } from '../cards/CardSheet'
import { PlasticCard } from '../cards/PlasticCard'
import { formatAmount, formatDate, formatDateTime, formatHtg, formatPhone, formatWhole, plural } from '../lib/format'
import { toast } from '../lib/toast'
import { usePointsRate } from '../settings/settings'
import { Button, linkClass } from '../ui/Button'
import { Field, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { Alert, Loading } from '../ui/messages'
import { Segmented } from '../ui/Segmented'
import { Sheet, SheetForm } from '../ui/Sheet'
import {
  type CustomerDetail,
  type CustomerTicket,
  HISTORY,
  missing,
  type PointMovement,
  type Progress,
  useCustomer,
  useGivePoints,
  useMoreTickets,
  useSaveCustomer,
} from './customers'
import { PhoneLink } from './PhoneLink'

type FormProps = { customer?: CustomerDetail; onClose: () => void; onSaved: (id: number) => void }

/** Without a customer, creates one. */
export function CustomerForm({ customer, onClose, onSaved }: FormProps) {
  const [form, setForm] = useState({
    fullName: customer?.fullName ?? '',
    phone: customer?.phone ?? '',
    email: customer?.email ?? '',
    address: customer?.address ?? '',
    note: customer?.note ?? '',
  })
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
        <Field label="E-mail (facultatif)">
          <input type="email" maxLength={120} value={form.email} onChange={(e) => set({ email: e.target.value })} className={fieldClass} />
        </Field>
        <Field label="Adresse (facultatif)" hint="Pour une livraison.">
          <input maxLength={160} value={form.address} onChange={(e) => set({ address: e.target.value })} className={fieldClass} />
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
  const [step, setStep] = useState<'edit' | 'card' | 'points' | null>(null)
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
            {c.email && (
              <a href={`mailto:${c.email}`} className={`block break-all ${linkClass}`}>
                {c.email}
              </a>
            )}
            {c.address && <span className="block">{c.address}</span>}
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
        <PhoneLink customer={c} mayChange={mayChange} />
        <Points customer={c} onGive={mayChange ? () => setStep('points') : undefined} />
        <Purchases customerId={c.id} tickets={c.tickets} />
        {step === 'points' && <PointsDialog customer={c} onClose={back} />}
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

const MOVEMENT: Record<PointMovement['kind'], string> = {
  earned: 'Gagnés',
  spent: 'Dépensés',
  refund: 'Remboursement',
  cancel: 'Vente annulée',
  adjust: 'À la main',
}

/** Not shown to a shop that gives no points and whose customer never had any. */
function Points({ customer: c, onGive }: { customer: CustomerDetail; onGive: (() => void) | undefined }) {
  const rate = usePointsRate().data?.rate ?? 0
  if (rate === 0 && c.pointMovements.length === 0) return null
  return (
    <section>
      <div className="flex items-center justify-between gap-4">
        <h3 className="font-bold font-display text-xl">Ses points</h3>
        {onGive && <Button onClick={onGive}>Ajouter ou retirer</Button>}
      </div>
      <p className="mt-1">
        <strong className="font-display text-[1.6rem] tabular-nums">{formatWhole(c.points * 100)}</strong>{' '}
        <span className="text-muted">
          {c.points < 0 ? 'Il a rendu des articles dont les points étaient déjà dépensés.' : `soit ${formatHtg(c.points * 100)}`}
        </span>
      </p>
      {c.pointMovements.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-muted">Derniers mouvements</summary>
          <ul className="mt-1">
            {c.pointMovements.map((m) => (
              <li key={m.id} className="flex justify-between gap-4 border-border border-b py-2.5">
                <span>
                  {MOVEMENT[m.kind]}
                  {m.reason && ` : ${m.reason}`}
                  <span className="block text-muted text-sm">
                    {formatDateTime(m.createdAt)}, {m.employeeName}
                  </span>
                </span>
                <strong className="whitespace-nowrap tabular-nums">
                  {m.points > 0 ? '+' : '−'}
                  {formatWhole(Math.abs(m.points) * 100)}
                </strong>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

function PointsDialog({ customer, onClose }: { customer: CustomerDetail; onClose: () => void }) {
  const [way, setWay] = useState<'give' | 'take'>('give')
  const [text, setText] = useState('')
  const [reason, setReason] = useState('')
  const give = useGivePoints(customer.id)
  const points = /^\d{1,6}$/.test(text.trim()) ? Number(text) : 0
  return (
    <Modal
      title={`Points de ${customer.fullName}`}
      confirm="Enregistrer"
      ready={points > 0 && reason.trim() !== ''}
      pending={give.isPending}
      error={give.error}
      onClose={onClose}
      onSubmit={() =>
        give.mutate(
          { points: way === 'give' ? points : -points, reason: reason.trim() },
          {
            onSuccess: () => {
              toast('Points enregistrés')
              onClose()
            },
          },
        )
      }
    >
      <div className="mt-5 grid gap-5">
        <Segmented
          legend="Sens"
          options={[
            { id: 'give', label: 'Ajouter' },
            { id: 'take', label: 'Retirer' },
          ]}
          value={way}
          onChange={setWay}
        />
        <Field label="Nombre de points">
          <input inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} className={fieldClass} />
        </Field>
        <Field label="Pourquoi ?" hint="La raison et votre nom restent dans ses mouvements.">
          <input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} className={fieldClass} />
        </Field>
      </div>
    </Modal>
  )
}

function Purchases({ customerId, tickets: latest }: { customerId: number; tickets: CustomerTicket[] }) {
  const more = useMoreTickets(customerId)
  const [older, setOlder] = useState<CustomerTicket[]>([])
  const [done, setDone] = useState(latest.length < HISTORY)
  const known = new Set(latest.map((t) => t.id))
  const tickets = [...latest, ...older.filter((t) => !known.has(t.id))]
  const here = useMe().data?.store.id
  if (!tickets.length) return null
  return (
    <section>
      <h3 className="font-bold font-display text-xl">Ses achats</h3>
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
      {more.error && <Alert className="mt-3">{more.error.message}</Alert>}
      {!done && (
        <Button
          pending={more.isPending}
          className="mt-4"
          onClick={() =>
            more.mutate(tickets.at(-1)!.id, {
              onSuccess: (page) => {
                setOlder([...older, ...page.tickets])
                setDone(page.tickets.length < HISTORY)
              },
            })
          }
        >
          Voir les achats d’avant
        </Button>
      )}
    </section>
  )
}
