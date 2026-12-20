import { useState } from 'react'
import { type Modifier, type Option, ruleOf, useModifiers } from '../catalog/modifiers'
import { formatHtg } from '../lib/format'
import { Modal } from '../ui/Modal'
import { Alert, Loading } from '../ui/messages'
import type { Product } from './till'

type ChoicesDialogProps = { item: Product; unitPriceCents: number; onAdd: (options: Option[]) => void; onClose: () => void }

/** What the customer wants with it. A needed answer blocks the button; the API checks it again. */
export function ChoicesDialog({ item, unitPriceCents, onAdd, onClose }: ChoicesDialogProps) {
  const modifiers = useModifiers()
  const [chosen, setChosen] = useState<number[]>([])
  const asked = modifiers.data?.modifiers.filter((m) => item.modifierIds.includes(m.id)) ?? []
  const options = asked.flatMap((m) => m.options).filter((o) => chosen.includes(o.id))
  const ready = modifiers.data !== undefined && asked.every((m) => !m.required || m.options.some((o) => chosen.includes(o.id)))
  const price = unitPriceCents + options.reduce((sum, o) => sum + o.priceCents, 0)
  const toggle = (m: Modifier, id: number, on: boolean) => {
    const others = m.multiple ? chosen.filter((c) => c !== id) : chosen.filter((c) => !m.options.some((o) => o.id === c))
    setChosen(on ? [...others, id] : others)
  }
  return (
    <Modal
      title={item.name}
      confirm={`Ajouter ${formatHtg(price)}`}
      ready={ready}
      pending={false}
      error={null}
      onClose={onClose}
      onSubmit={() => onAdd(options)}
    >
      {modifiers.isPending && <Loading className="mt-5">Chargement des choix…</Loading>}
      {modifiers.error && <Alert className="mt-5">{modifiers.error.message}</Alert>}
      <div className="mt-5 grid gap-6">
        {asked.map((m) => (
          <fieldset key={m.id}>
            <legend className="font-bold font-display text-lg">{m.name}</legend>
            <p className="text-muted text-sm">{ruleOf(m)}</p>
            <div className="mt-2.5 grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2.5">
              {m.options.map((o) => (
                <label
                  key={o.id}
                  className="flex min-h-14 cursor-pointer items-center gap-3 rounded-[12px] border-2 border-border px-3.5 py-2.5 leading-tight has-checked:border-strong has-checked:bg-bg has-focus-visible:outline-3 has-focus-visible:outline-strong"
                >
                  {/* Checkboxes even for a single choice: a second touch takes it back, which a radio button cannot do. */}
                  <input
                    type="checkbox"
                    checked={chosen.includes(o.id)}
                    onChange={(e) => toggle(m, o.id, e.target.checked)}
                    className="size-5 shrink-0 accent-strong"
                  />
                  <span className="min-w-0">
                    {o.name}
                    {o.priceCents > 0 && <span className="block text-muted text-sm tabular-nums">+ {formatHtg(o.priceCents)}</span>}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
    </Modal>
  )
}
