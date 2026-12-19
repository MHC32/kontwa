import { useState } from 'react'
import { useMe } from '../auth/session'
import { useTillItems } from '../cards/cards'
import type { CardRule } from '../customers/customers'
import { centsToText, formatHtg, parseDecimal } from '../lib/format'
import { toast } from '../lib/toast'
import { Button, linkClass } from '../ui/Button'
import { Field, fieldClass, SearchBox } from '../ui/fields'
import { Alert, Loading } from '../ui/messages'
import { type SavedCardRule, useCardRule, useSaveCardRule } from './settings'

const RULES: Array<{ id: CardRule; label: string; help: string }> = [
  { id: 'free', label: 'Gratuite', help: 'Tout client qui en veut une.' },
  { id: 'sold', label: 'Vendue', help: 'La carte est un article, avec son prix.' },
  { id: 'purchases', label: 'Après plusieurs achats', help: 'Pour remercier ceux qui reviennent.' },
  { id: 'amount', label: 'Après un montant dépensé', help: 'Tous les achats du client s’ajoutent.' },
]

/** How a customer gets a card. */
export function CardRuleForm() {
  const rule = useCardRule()
  if (rule.error) return <Alert>{rule.error.message}</Alert>
  return rule.data ? <RuleForm saved={rule.data} /> : <Loading>Chargement…</Loading>
}

function RuleForm({ saved }: { saved: SavedCardRule }) {
  const owner = useMe().data?.role === 'owner'
  const [rule, setRule] = useState(saved.rule)
  const [product, setProduct] = useState(saved.productId === null ? null : { id: saved.productId, name: saved.productName ?? '' })
  const [purchases, setPurchases] = useState(String(saved.purchases ?? 10))
  const [min, setMin] = useState(centsToText(saved.minCents))
  const [amount, setAmount] = useState(centsToText(saved.amountCents ?? 1_000_000))
  const save = useSaveCardRule()
  const minCents = parseDecimal(min || '0', 2)
  const amountCents = parseDecimal(amount, 2)
  const count = /^\d{1,4}$/.test(purchases) ? Number(purchases) : 0
  const body =
    rule === 'free'
      ? { rule }
      : rule === 'sold'
        ? product && { rule, productId: product.id }
        : rule === 'purchases'
          ? count > 0 && count <= 1000 && minCents !== null && { rule, purchases: count, minCents }
          : !!amountCents && { rule, amountCents }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (body && !save.isPending) save.mutate(body, { onSuccess: () => toast('Règle enregistrée') })
      }}
    >
      <fieldset disabled={!owner} className="grid gap-5">
        <legend className="mb-3 font-semibold">Comment un client reçoit sa carte</legend>
        <div className="grid gap-2">
          {RULES.map((r) => (
            <label key={r.id} className="flex gap-3 rounded-[10px] border-2 border-border px-4 py-3 has-checked:border-strong">
              <input type="radio" name="card-rule" checked={rule === r.id} onChange={() => setRule(r.id)} className="mt-1 size-5 accent-strong" />
              <span>
                <strong className="block">{r.label}</strong>
                <span className="text-muted">{r.help}</span>
              </span>
            </label>
          ))}
        </div>
        {rule === 'sold' &&
          (product ? (
            <p>
              Article : <strong>{product.name}</strong>{' '}
              <button type="button" onClick={() => setProduct(null)} className={linkClass}>
                Changer
              </button>
            </p>
          ) : (
            <ChooseItem onChoose={setProduct} />
          ))}
        {rule === 'purchases' && (
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Nombre d’achats">
              <input inputMode="numeric" required value={purchases} onChange={(e) => setPurchases(e.target.value)} className={fieldClass} />
            </Field>
            <Field
              label="Achat minimum (HTG)"
              hint={minCents ? `Un achat de moins de ${formatHtg(minCents)} ne compte pas.` : 'Tous les achats comptent.'}
            >
              <input inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} className={fieldClass} />
            </Field>
          </div>
        )}
        {rule === 'amount' && (
          <Field label="Montant dépensé (HTG)">
            <input inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} className={fieldClass} />
          </Field>
        )}
        <p className="text-muted">
          Une carte gagnée reste gagnée, même si vous changez la règle. Les ventes annulées ou remboursées ne comptent pas.
        </p>
        {save.isError && <Alert>{save.error.message}</Alert>}
        {owner && (
          <Button type="submit" variant="main" pending={save.isPending} disabled={!body} className="justify-self-start">
            Enregistrer la règle
          </Button>
        )}
      </fieldset>
    </form>
  )
}

function ChooseItem({ onChoose }: { onChoose: (item: { id: number; name: string }) => void }) {
  const [search, setSearch] = useState('')
  const found = useTillItems(search)
  return (
    <div>
      <SearchBox value={search} onSearch={setSearch} label="Article vendu comme carte" placeholder="Article vendu comme carte" />
      <ul className="mt-2">
        {found.data?.products.map((p) => (
          <li key={p.id} className="flex items-center justify-between gap-4 border-border border-b py-2.5">
            <span>
              {p.name}
              <span className="block text-muted text-sm">{p.priceCents === null ? 'Prix libre' : formatHtg(p.priceCents)}</span>
            </span>
            <button type="button" onClick={() => onChoose(p)} aria-label={`Choisir ${p.name}`} className={linkClass}>
              Choisir
            </button>
          </li>
        ))}
      </ul>
      {found.data?.products.length === 0 && <p className="mt-3 text-muted">Créez d’abord un article « Carte » avec son prix.</p>}
      {found.error && <Alert className="mt-3">{found.error.message}</Alert>}
    </div>
  )
}
