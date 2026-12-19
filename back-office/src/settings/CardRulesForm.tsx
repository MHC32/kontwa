import { useState } from 'react'
import { useMe } from '../auth/session'
import { DesignPicker } from '../cards/DesignPicker'
import { PlasticCard } from '../cards/PlasticCard'
import { centsToText, formatHtg, parseDecimal } from '../lib/format'
import { toast } from '../lib/toast'
import { Button } from '../ui/Button'
import { Field, fieldClass } from '../ui/fields'
import { Alert, Loading } from '../ui/messages'
import { type CardRules, useCardRules, useSaveCardRules } from './settings'

/** The look of the store's cards, and when the customer's PIN is asked. Only the owner changes them. */
export function CardRulesForm() {
  const rules = useCardRules()
  if (rules.error) return <Alert>{rules.error.message}</Alert>
  return rules.data ? <RulesForm saved={rules.data} /> : <Loading>Chargement…</Loading>
}

function explain(pinFromCents: number | null, pinlessMaxCents: number | null) {
  if (pinFromCents === null || pinlessMaxCents === null) return 'Tapez deux montants, par exemple 1000 et 2000.'
  if (pinFromCents === 0 || pinlessMaxCents === 0) return 'Le PIN est demandé à chaque paiement.'
  return `Un achat de ${formatHtg(pinFromCents)} ou plus demande le PIN. Les petits achats aussi, quand ensemble ils dépassent ${formatHtg(pinlessMaxCents)} depuis le dernier PIN.`
}

function RulesForm({ saved }: { saved: CardRules }) {
  const owner = useMe().data?.role === 'owner'
  const [design, setDesign] = useState(saved.design)
  const [from, setFrom] = useState(centsToText(saved.pinFromCents))
  const [total, setTotal] = useState(centsToText(saved.pinlessMaxCents))
  const save = useSaveCardRules()
  const pinFromCents = parseDecimal(from, 2)
  const pinlessMaxCents = parseDecimal(total, 2)
  const valid = pinFromCents !== null && pinlessMaxCents !== null
  const changed = design !== saved.design || pinFromCents !== saved.pinFromCents || pinlessMaxCents !== saved.pinlessMaxCents
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (valid && !save.isPending)
          save.mutate({ design, pinFromCents, pinlessMaxCents }, { onSuccess: () => toast('Cartes des clients enregistrées') })
      }}
      className="grid gap-5"
    >
      <fieldset disabled={!owner} className="grid gap-5">
        <PlasticCard card={{ holderName: 'Nom du client', cardNumber: '950900000000', customerNumber: 1, design, status: 'active' }} />
        <DesignPicker legend="Style des nouvelles cartes" value={design} onChange={setDesign} />
        <p className="text-muted">Les cartes déjà données à vos clients gardent leur style.</p>
      </fieldset>
      <fieldset disabled={!owner} className="grid gap-5 sm:grid-cols-2">
        <Field label="PIN dès un achat de (HTG)">
          <input inputMode="decimal" required value={from} onChange={(e) => setFrom(e.target.value)} className={fieldClass} />
        </Field>
        <Field label="Total permis sans PIN (HTG)">
          <input inputMode="decimal" required value={total} onChange={(e) => setTotal(e.target.value)} className={fieldClass} />
        </Field>
      </fieldset>
      <p className="text-muted">{explain(pinFromCents, pinlessMaxCents)}</p>
      {save.isError && <Alert>{save.error.message}</Alert>}
      {owner ? (
        <Button type="submit" variant="main" pending={save.isPending} disabled={!valid || !changed} className="justify-self-start">
          Enregistrer
        </Button>
      ) : (
        <p className="text-muted">Seul le propriétaire peut changer ces réglages.</p>
      )}
    </form>
  )
}
