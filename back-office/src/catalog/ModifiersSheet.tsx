import { X } from 'lucide-react'
import { useState } from 'react'
import { centsToText, formatAmount, parseDecimal, plural } from '../lib/format'
import { toast } from '../lib/toast'
import { Button, linkClass } from '../ui/Button'
import { Check, Field, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { Alert, Empty, Loading } from '../ui/messages'
import { Sheet } from '../ui/Sheet'
import { AMOUNT } from './inputs'
import { type Modifier, ruleOf, useDeleteModifier, useModifiers, useSaveModifier } from './modifiers'

/** The lists of extras and choices of the business. Which item offers which one is said in the item's own form. */
export function ModifiersSheet({ onClose }: { onClose: () => void }) {
  const modifiers = useModifiers()
  const [open, setOpen] = useState<Modifier | 'new' | null>(null)
  const list = modifiers.data?.modifiers
  return (
    <Sheet title="Suppléments et choix" onClose={onClose}>
      <div className="flex flex-col gap-5 px-7 py-6">
        <p className="text-muted">La caisse les propose quand on touche l’article : la cuisson d’un plat, du fromage en plus, un emballage cadeau.</p>
        {modifiers.isPending && <Loading>Chargement des listes…</Loading>}
        {modifiers.error && <Alert>{modifiers.error.message}</Alert>}
        {list?.length === 0 && <Empty title="Aucune liste">Créez-en une, puis cochez-la dans la fiche des articles qui la proposent.</Empty>}
        {list && list.length > 0 && (
          <ul>
            {list.map((m) => (
              <li key={m.id} className="border-border border-b py-4 first:pt-0">
                <div className="flex items-baseline justify-between gap-4">
                  <h3 className="font-bold font-display text-lg">{m.name}</h3>
                  <button type="button" onClick={() => setOpen(m)} aria-label={`Modifier ${m.name}`} className={linkClass}>
                    Modifier
                  </button>
                </div>
                <p className="text-muted text-sm">
                  {ruleOf(m)}. {m.itemCount ? `Proposé avec ${plural(m.itemCount, 'article')}.` : 'Aucun article ne le propose encore.'}
                </p>
                <p className="mt-1.5">{m.options.map((o) => (o.priceCents ? `${o.name} +${formatAmount(o.priceCents)}` : o.name)).join(', ')}</p>
              </li>
            ))}
          </ul>
        )}
        <Button onClick={() => setOpen('new')} className="w-fit">
          Nouvelle liste
        </Button>
      </div>
      {open && <ModifierDialog modifier={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
    </Sheet>
  )
}

let nextKey = 0
const blank = () => ({ key: nextKey++, id: undefined as number | undefined, name: '', price: '' })

function ModifierDialog({ modifier, onClose }: { modifier: Modifier | undefined; onClose: () => void }) {
  const [deleting, setDeleting] = useState(false)
  const [name, setName] = useState(modifier?.name ?? '')
  const [required, setRequired] = useState(modifier?.required ?? false)
  const [multiple, setMultiple] = useState(modifier?.multiple ?? true)
  const [rows, setRows] = useState(
    () => modifier?.options.map((o) => ({ ...blank(), id: o.id, name: o.name, price: centsToText(o.priceCents) })) ?? [blank()],
  )
  const save = useSaveModifier(modifier?.id)
  const setRow = (key: number, change: object) => setRows(rows.map((r) => (r.key === key ? { ...r, ...change } : r)))
  if (modifier && deleting) return <DeleteDialog modifier={modifier} onClose={onClose} />
  return (
    <Modal
      title={modifier ? 'Modifier la liste' : 'Nouvelle liste'}
      confirm="Enregistrer"
      ready={name.trim() !== '' && rows.length > 0 && rows.every((r) => r.name.trim())}
      pending={save.isPending}
      error={save.error}
      onClose={onClose}
      onSubmit={() =>
        save.mutate(
          {
            name: name.trim(),
            required,
            multiple,
            options: rows.map((r) => ({ ...(r.id !== undefined && { id: r.id }), name: r.name.trim(), priceCents: parseDecimal(r.price, 2) ?? 0 })),
          },
          {
            onSuccess: () => {
              toast('Liste enregistrée')
              onClose()
            },
          },
        )
      }
    >
      <div className="mt-5 grid gap-4">
        <Field label="Nom de la liste">
          <input required maxLength={40} placeholder="Suppléments" value={name} onChange={(e) => setName(e.target.value)} className={fieldClass} />
        </Field>
        <fieldset className="grid gap-2.5">
          <legend className="mb-2 font-semibold">Choix proposés</legend>
          {rows.map((row, i) => (
            <div key={row.key} className="grid grid-cols-[minmax(0,1fr)_5.5rem_auto] sm:grid-cols-[minmax(0,1fr)_7rem_auto] gap-2.5">
              <input
                required
                maxLength={40}
                aria-label={`Choix ${i + 1}`}
                placeholder="Fromage"
                value={row.name}
                onChange={(e) => setRow(row.key, { name: e.target.value })}
                className={fieldClass}
              />
              <input
                {...AMOUNT}
                aria-label={`Prix en plus du choix ${i + 1} (HTG)`}
                placeholder="+ 0 HTG"
                value={row.price}
                onChange={(e) => setRow(row.key, { price: e.target.value })}
                className={fieldClass}
              />
              <button
                type="button"
                aria-label={`Retirer le choix ${i + 1}`}
                disabled={rows.length === 1}
                onClick={() => setRows(rows.filter((r) => r.key !== row.key))}
                className="grid size-11 place-items-center self-center rounded-[10px] text-muted hover:bg-bg disabled:opacity-40"
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            </div>
          ))}
          <Button onClick={() => setRows([...rows, blank()])} className="w-fit">
            Ajouter un choix
          </Button>
        </fieldset>
        <Check label="Le client peut en prendre plusieurs" checked={multiple} onChange={setMultiple} />
        <Check label="Il faut choisir avant de vendre" checked={required} onChange={setRequired} />
      </div>
      {modifier && (
        <button type="button" onClick={() => setDeleting(true)} className="mt-4 font-semibold text-danger underline underline-offset-3">
          Supprimer cette liste
        </button>
      )}
    </Modal>
  )
}

function DeleteDialog({ modifier, onClose }: { modifier: Modifier; onClose: () => void }) {
  const remove = useDeleteModifier(modifier.id)
  return (
    <Modal
      title={`Supprimer « ${modifier.name} » ?`}
      confirm="Supprimer"
      danger
      ready
      pending={remove.isPending}
      error={remove.error}
      onClose={onClose}
      onSubmit={() =>
        remove.mutate(undefined, {
          onSuccess: () => {
            toast('Liste supprimée')
            onClose()
          },
        })
      }
    >
      <p className="mt-2 text-muted">La caisse ne la proposera plus. Les anciens tickets gardent ce qui a été choisi.</p>
    </Modal>
  )
}
