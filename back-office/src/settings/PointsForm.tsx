import { useState } from 'react'
import { useMe } from '../auth/session'
import { AMOUNT } from '../catalog/inputs'
import { centsToText, formatQuantity, parseDecimal, plural } from '../lib/format'
import { toast } from '../lib/toast'
import { Button } from '../ui/Button'
import { Check, Field, fieldClass } from '../ui/fields'
import { Alert, Loading } from '../ui/messages'
import { usePointsRate, useSavePointsRate } from './settings'

const MAX_RATE = 2000 // 20 %, like the API

export function PointsForm() {
  const { data, error } = usePointsRate()
  if (!data) return error ? <Alert>{error.message}</Alert> : <Loading>Chargement…</Loading>
  return <RateForm saved={data.rate} />
}

function RateForm({ saved }: { saved: number }) {
  const owner = useMe().data?.role === 'owner'
  const [on, setOn] = useState(saved > 0)
  const [text, setText] = useState(centsToText(saved || 100))
  const save = useSavePointsRate()
  const typed = parseDecimal(text, 2)
  const good = typed !== null && typed > 0 && typed <= MAX_RATE
  const rate = on ? typed : 0
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (rate !== null && !save.isPending) save.mutate({ rate }, { onSuccess: () => toast('Points enregistrés') })
      }}
    >
      <fieldset disabled={!owner} className="grid gap-5">
        <legend className="sr-only">Points des clients</legend>
        <Check label="Donner des points aux clients" checked={on} onChange={setOn} />
        {on && (
          <Field
            label="Part de l’achat rendue en points (%)"
            hint={good ? `Pour 1 000 HTG d’achats : ${plural(Math.floor(typed / 10), 'point')}.` : `Entre 0,01 et ${formatQuantity(MAX_RATE / 100)}.`}
          >
            <input {...AMOUNT} value={text} onChange={(e) => setText(e.target.value)} className={fieldClass} />
          </Field>
        )}
        {!on && saved > 0 && <p className="text-muted">Les clients gardent les points qu’ils ont et peuvent encore les dépenser.</p>}
        {save.error && <Alert>{save.error.message}</Alert>}
        {owner ? (
          <Button type="submit" pending={save.isPending} disabled={rate === saved || (on && !good)} className="w-fit">
            Enregistrer les points
          </Button>
        ) : (
          <p className="font-semibold">Seul le propriétaire change cette règle.</p>
        )}
      </fieldset>
    </form>
  )
}
