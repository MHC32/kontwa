import { ClipboardCheck } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useCategories } from '../catalog/catalog'
import { toQuantity } from '../catalog/inputs'
import { formatDateTime, formatQuantity, formatWhole, plural } from '../lib/format'
import { imageUrl } from '../lib/image'
import { toast } from '../lib/toast'
import { useSuppliers } from '../purchases/purchases'
import { Button } from '../ui/Button'
import { Badge, Field, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { Alert, Empty, Loading } from '../ui/messages'
import { ProductPhoto } from '../ui/pictures'
import { Sheet, SheetForm } from '../ui/Sheet'
import { type Count, type CountItem, useCloseCount, useCount, useCountLine, useCounts, useStartCount } from './stock'

export function StartCount() {
  const [open, setOpen] = useState(false)
  const [what, setWhat] = useState('') // "categoryId:3" or "supplierId:1"; nothing is the whole shop
  const navigate = useNavigate()
  const categories = useCategories()
  const suppliers = useSuppliers().data?.suppliers.filter((s) => !s.archived) ?? []
  const [field, chosen] = what.split(':')
  const start = useStartCount()
  return (
    <>
      <Button variant="main" onClick={() => setOpen(true)}>
        <ClipboardCheck className="size-5" aria-hidden="true" />
        Compter les rayons
      </Button>
      {open && (
        <Modal
          title="Compter les rayons"
          confirm="Commencer"
          ready
          pending={start.isPending}
          error={start.error}
          onClose={() => setOpen(false)}
          onSubmit={() =>
            start.mutate(field ? { [field]: Number(chosen) } : {}, {
              onSuccess: ({ id }) => {
                setOpen(false)
                navigate(`/stock/inventaires/${id}`)
              },
            })
          }
        >
          <p className="mt-2 text-muted">La caisse peut continuer à vendre : ce qui part pendant le comptage est pris en compte.</p>
          <div className="mt-5">
            <Field label="Quels rayons ?">
              <select value={what} onChange={(e) => setWhat(e.target.value)} className={fieldClass}>
                <option value="">Tout le magasin</option>
                <optgroup label="Une catégorie">
                  {categories.data?.categories.map((c) => (
                    <option key={c.id} value={`categoryId:${c.id}`}>
                      {c.name}
                    </option>
                  ))}
                </optgroup>
                {suppliers.length > 0 && (
                  <optgroup label="Ce que livre un fournisseur">
                    {suppliers.map((s) => (
                      <option key={s.id} value={`supplierId:${s.id}`}>
                        {s.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </Field>
          </div>
        </Modal>
      )}
    </>
  )
}

const STATUS = { open: ['En cours', 'warning'], closed: ['Terminé', 'success'], cancelled: ['Abandonné', 'muted'] } as const

/** "Il manque 1 200 HTG" reads better than a negative number. */
function gapWords({ counted, gaps, gapCents }: Count['progress']) {
  if (!counted) return 'Rien n’est encore compté'
  if (!gaps) return 'Tout est juste'
  const money = gapCents ? `, ${gapCents < 0 ? 'il manque' : 'en trop :'} ${formatWhole(Math.abs(gapCents))} HTG au coût d’achat` : ''
  return `${plural(gaps, 'écart')}${money}`
}

export function Counts() {
  const { data, error, isPending } = useCounts()
  return (
    <>
      {isPending && <Loading className="mt-8">Chargement des inventaires…</Loading>}
      {error && <Alert className="mt-8">{error.message}</Alert>}
      {data?.counts.length === 0 && <Empty title="Aucun inventaire">Comptez un rayon de temps en temps : l’écart montre ce qui se perd.</Empty>}
      <ul className="mt-6">
        {data?.counts.map((c) => (
          <li key={c.id}>
            <Link
              to={`/stock/inventaires/${c.id}`}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-border border-b px-2 py-4 hover:bg-surface"
            >
              <strong className="font-semibold text-[1.05rem]">{c.label}</strong>
              <span className="text-right">
                <Badge tone={STATUS[c.status][1]}>{STATUS[c.status][0]}</Badge>
              </span>
              <span className="text-muted text-sm">
                {c.progress.counted} sur {c.progress.total} comptés, {formatDateTime(c.createdAt)}, {c.createdBy}
              </span>
              <span className="text-right text-sm max-sm:col-span-full max-sm:text-left">{c.status !== 'cancelled' && gapWords(c.progress)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  )
}

export function CountSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, error } = useCount(id)
  const close = useCloseCount(Number(id))
  const end = (how: 'close' | 'cancel') =>
    close.mutate(how, {
      onSuccess: () => {
        toast(how === 'close' ? 'Inventaire terminé, le stock est corrigé' : 'Inventaire abandonné, rien n’a changé')
        onClose()
      },
    })
  const open = data?.status === 'open'
  const percent = data ? Math.round((data.progress.counted / Math.max(1, data.progress.total)) * 100) : 0
  return (
    <Sheet
      title={data ? `Inventaire : ${data.label}` : 'Inventaire'}
      onClose={onClose}
      top={
        data && (
          <div className="mt-4">
            <div className="h-2.5 overflow-hidden rounded-full bg-on-wall/20">
              <div className="h-full rounded-full bg-on-wall transition-[width]" style={{ width: `${percent}%` }} />
            </div>
            <p className="mt-2 font-semibold">
              {data.progress.counted} sur {data.progress.total} comptés. {gapWords(data.progress)}.
            </p>
          </div>
        )
      }
    >
      <SheetForm
        onSubmit={() => undefined} // each line saves itself; Enter must not close the count
        footer={
          open && (
            <>
              <Button variant="main" disabled={!data.progress.counted} pending={close.isPending} onClick={() => end('close')} className="flex-1">
                Corriger le stock
              </Button>
              <Button disabled={close.isPending} onClick={() => end('cancel')}>
                Abandonner
              </Button>
            </>
          )
        }
      >
        {(error ?? close.error) && <Alert>{(error ?? close.error)?.message}</Alert>}
        {!data && !error && <Loading>Chargement de l’inventaire…</Loading>}
        {open && <p className="text-muted">Écrivez ce que vous voyez sur le rayon. Une ligne vide ne change rien.</p>}
        {data && (
          <ul>
            {data.items?.map((i) => (
              <CountLine key={i.productId} countId={data.id} item={i} open={data.status === 'open'} />
            ))}
          </ul>
        )}
      </SheetForm>
    </Sheet>
  )
}

/** Saved when the box is left. What the computer expects only shows once the hand has counted: nobody copies the answer. */
function CountLine({ countId, item, open }: { countId: number; item: CountItem; open: boolean }) {
  const shown = item.counted === null ? '' : String(item.counted).replace('.', ',')
  const [text, setText] = useState(shown)
  const save = useCountLine(countId, item.productId)
  const weight = item.soldBy === 'weight'
  const typed = toQuantity(text)
  const wrong = text.trim() !== '' && (typed === null || (!weight && !Number.isInteger(typed)))
  const commit = () => {
    if (!wrong && typed !== item.counted) save.mutate(typed)
  }
  const gap = item.counted !== null && item.expected !== null ? Math.round((item.counted - item.expected) * 1000) / 1000 : null
  const unit = weight ? ' kg' : ''
  return (
    <li className="flex items-center gap-3 border-border border-b py-2.5">
      <ProductPhoto src={imageUrl(item.photoId)} size="thumb" />
      <div className="min-w-0 flex-1">
        {item.name}
        <p className="text-sm" aria-live="polite">
          {save.isError || wrong ? (
            <span className="font-semibold text-danger">
              {wrong ? (weight ? 'Un poids, par exemple 2,5' : 'Un nombre entier') : save.error?.message}
            </span>
          ) : gap === null ? (
            <span className="text-muted">Pas compté</span>
          ) : gap === 0 ? (
            <span className="text-success">Juste</span>
          ) : (
            <span className="font-semibold text-warning">
              {gap < 0 ? 'Manque' : 'En trop :'} {formatQuantity(Math.abs(gap))}
              {unit}, attendu {formatQuantity(item.expected ?? 0)}
              {unit}
            </span>
          )}
        </p>
      </div>
      {open ? (
        <input
          aria-label={`Compté pour ${item.name}${weight ? ' (kg)' : ''}`}
          aria-invalid={wrong}
          inputMode={weight ? 'decimal' : 'numeric'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            commit()
          }}
          className={`${fieldClass} w-24! text-center font-bold`}
        />
      ) : (
        <strong className="font-display text-lg tabular-nums">
          {item.counted === null ? '–' : formatQuantity(item.counted)}
          {item.counted !== null && unit}
        </strong>
      )}
    </li>
  )
}
