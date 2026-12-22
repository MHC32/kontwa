import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { lookupCard } from '../cards/cards'
import { ReadCard } from '../cards/TapZone'
import { formatPhone, plural } from '../lib/format'
import { Button } from '../ui/Button'
import { Field, fieldClass, SearchBox } from '../ui/fields'
import { Alert } from '../ui/messages'
import { Sheet } from '../ui/Sheet'
import { type Buyer, useAddBuyer, useBuyers } from './till'

/** Who is buying: found by name, phone or card, or written down now. */
export function BuyerSheet({ onChosen, onClose }: { onChosen: (buyer: Buyer) => void; onClose: () => void }) {
  const [search, setSearch] = useState('')
  const [form, setForm] = useState<{ fullName: string; phone: string } | null>(null)
  const found = useBuyers(search)
  const add = useAddBuyer()
  const byCard = useMutation({
    mutationFn: lookupCard,
    onSuccess: (c, token) =>
      onChosen({
        id: c.customerId,
        number: c.customerNumber,
        fullName: c.holderName,
        phone: c.customerPhone,
        cardId: c.id,
        points: c.customerPoints,
        token,
      }),
  })
  if (form) {
    return (
      <Sheet key="new" title="Nouveau client" onClose={() => setForm(null)}>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            event.stopPropagation()
            if (!add.isPending) add.mutate({ ...form, fullName: form.fullName.trim() }, { onSuccess: onChosen })
          }}
          className="grid gap-5 px-7 py-6"
        >
          <Field label="Nom">
            <input
              required
              maxLength={60}
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
              className={fieldClass}
            />
          </Field>
          <Field label="Téléphone (facultatif)">
            <input
              type="tel"
              maxLength={30}
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className={fieldClass}
            />
          </Field>
          {add.error && <Alert>{add.error.message}</Alert>}
          <Button type="submit" variant="main" pending={add.isPending}>
            Ajouter
          </Button>
        </form>
      </Sheet>
    )
  }
  const people = search.length >= 2 ? (found.data?.customers ?? []) : []
  return (
    <Sheet key="find" title="Le client" onClose={onClose}>
      <div className="flex flex-col gap-5 px-7 py-6">
        <SearchBox value={search} onSearch={setSearch} label="Chercher un client" placeholder="Nom ou téléphone" />
        {people.length > 0 && (
          <ul>
            {people.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => onChosen(c)} className="w-full border-border border-b px-2 py-3 text-left hover:bg-bg">
                  <strong className="block">{c.fullName}</strong>
                  <span className="text-muted text-sm">
                    Nº {c.number}
                    {c.phone && `, ${formatPhone(c.phone)}`}
                    {c.points > 0 && `, ${plural(c.points, 'point')}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {search.length >= 2 && found.data && people.length === 0 && <p className="text-muted">Personne à ce nom.</p>}
        {found.error && <Alert>{found.error.message}</Alert>}
        <Button onClick={() => setForm(/\d{4}/.test(search) ? { fullName: '', phone: search } : { fullName: search, phone: '' })}>
          Nouveau client
        </Button>
        <ReadCard disabled={byCard.isPending} onToken={byCard.mutate} />
        {byCard.error && <Alert>{byCard.error.message}</Alert>}
      </div>
    </Sheet>
  )
}
