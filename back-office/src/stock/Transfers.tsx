import { ArrowRight, Truck } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { useMe } from '../auth/session'
import { formatDateTime, formatQuantity, plural } from '../lib/format'
import { imageUrl } from '../lib/image'
import { toast } from '../lib/toast'
import { Button, buttonClass } from '../ui/Button'
import { Badge, Field, fieldClass } from '../ui/fields'
import { ItemPicker, type Line } from '../ui/ItemPicker'
import { Alert, Empty, Loading } from '../ui/messages'
import { ProductPhoto, StoreLogo } from '../ui/pictures'
import { Sheet, SheetForm } from '../ui/Sheet'
import { type Transfer, useCloseTransfer, useDestinations, useSendTransfer, useTransfer, useTransfers } from './stock'

export const NewTransferLink = () => (
  <Link to="/stock/transferts/nouveau" className={buttonClass('main')}>
    <Truck className="size-5" aria-hidden="true" />
    Envoyer du stock
  </Link>
)

/** The state of a transfer, told from the shop where the reader stands. */
function TransferBadge({ transfer: t, here }: { transfer: Transfer; here: number | undefined }) {
  if (t.status === 'received') return <Badge tone="success">Reçu</Badge>
  if (t.status === 'cancelled') return <Badge tone="muted">Annulé</Badge>
  return <Badge tone="warning">{t.to.id === here ? 'À recevoir' : 'En route'}</Badge>
}

export function Transfers({ several }: { several: boolean }) {
  const here = useMe().data?.store.id
  const { data, error, isPending } = useTransfers()
  return (
    <>
      {isPending && <Loading className="mt-8">Chargement des transferts…</Loading>}
      {error && <Alert className="mt-8">{error.message}</Alert>}
      {data?.transfers.length === 0 && (
        <Empty title="Aucun transfert" action={several && <NewTransferLink />}>
          {several
            ? 'Envoyez de la marchandise d’un magasin à l’autre : elle quitte un rayon et arrive dans l’autre.'
            : 'Les transferts servent à déplacer de la marchandise entre deux magasins. Vous en avez un seul pour l’instant.'}
        </Empty>
      )}
      <ul className="mt-6">
        {data?.transfers.map((t) => (
          <li key={t.id}>
            <Link
              to={`/stock/transferts/${t.id}`}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-border border-b px-2 py-4 hover:bg-surface"
            >
              <Route transfer={t} />
              <TransferBadge transfer={t} here={here} />
              <span className="text-muted text-sm">
                {plural(t.itemCount, 'article')}, {formatDateTime(t.createdAt)}, {t.createdBy}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  )
}

const Route = ({ transfer: t }: { transfer: Transfer }) => (
  <strong className="flex flex-wrap items-center gap-x-2.5 font-semibold text-[1.05rem]">
    {t.from.name}
    <ArrowRight className="size-5 text-muted" aria-label="vers" />
    {t.to.name}
  </strong>
)

export function TransferSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const here = useMe().data?.store.id
  const { data: t, error } = useTransfer(id)
  const close = useCloseTransfer(Number(id))
  const end = (how: 'receive' | 'cancel') =>
    close.mutate(how, {
      onSuccess: () => {
        toast(how === 'receive' ? 'Marchandise reçue, le stock est à jour' : 'Transfert annulé, la marchandise est de retour')
        onClose()
      },
    })
  const incoming = t?.to.id === here
  return (
    <Sheet title="Transfert" onClose={onClose} top={t && <Journey transfer={t} />}>
      <SheetForm
        onSubmit={() => !close.isPending && incoming && end('receive')}
        footer={
          t?.status === 'sent' &&
          (incoming ? (
            <Button type="submit" variant="main" pending={close.isPending} className="flex-1">
              Tout est arrivé
            </Button>
          ) : (
            <Button variant="danger-line" pending={close.isPending} onClick={() => end('cancel')} className="flex-1">
              Annuler et reprendre la marchandise
            </Button>
          ))
        }
      >
        {(error ?? close.error) && <Alert>{(error ?? close.error)?.message}</Alert>}
        {!t && !error && <Loading>Chargement du transfert…</Loading>}
        {t && (
          <>
            <div>
              <TransferBadge transfer={t} here={here} />
              <p className="mt-2.5 text-muted">
                Envoyé par {t.createdBy}, {formatDateTime(t.createdAt)}.
                {t.closedAt && ` ${t.status === 'received' ? 'Reçu' : 'Annulé'} par ${t.closedBy}, ${formatDateTime(t.closedAt)}.`}
              </p>
              {t.note && <p className="mt-1">« {t.note} »</p>}
            </div>
            <ul>
              {t.items.map((i) => (
                <li key={i.productId} className="flex items-center gap-3 border-border border-b py-2.5">
                  <ProductPhoto src={imageUrl(i.photoId)} size="thumb" />
                  <span className="min-w-0 flex-1">{i.name}</span>
                  <strong className="font-display text-lg tabular-nums">
                    {formatQuantity(i.quantity)}
                    {i.soldBy === 'weight' && ' kg'}
                  </strong>
                </li>
              ))}
            </ul>
            {t.status === 'sent' && incoming && (
              <p className="text-muted">
                Quelque chose manque ou s’est cassé en route ? Recevez le tout, puis déclarez la perte sur la fiche de l’article.
              </p>
            )}
          </>
        )}
      </SheetForm>
    </Sheet>
  )
}

/** The two shops and the road between them. */
const Journey = ({ transfer: t }: { transfer: Transfer }) => (
  <div className="mt-5 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 text-center">
    {[t.from, null, t.to].map((shop) =>
      shop ? (
        <div key={shop.id} className="flex flex-col items-center gap-2 font-semibold leading-tight">
          <StoreLogo name={shop.name} src={imageUrl(shop.logoId)} />
          {shop.name}
        </div>
      ) : (
        <Truck key="road" className="size-8" strokeWidth={1.6} aria-label="vers" />
      ),
    )}
  </div>
)

export function NewTransferSheet({ onClose }: { onClose: () => void }) {
  const destinations = useDestinations()
  const [chosen, setChosen] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const [note, setNote] = useState('')
  // The same load keeps its id: sending again after a lost answer never moves the goods twice. Another load is another transfer.
  const [clientId, setClientId] = useState(() => crypto.randomUUID())
  const send = useSendTransfer()
  const stores = destinations.data?.stores
  const toStoreId = Number(chosen || stores?.[0]?.id)
  return (
    <Sheet title="Envoyer du stock" onClose={onClose}>
      <SheetForm
        onSubmit={() =>
          !send.isPending &&
          lines.length &&
          toStoreId &&
          send.mutate(
            { clientId, toStoreId, note, items: lines.map((l) => ({ productId: l.item.id, quantity: l.quantity })) },
            {
              onSuccess: () => {
                toast('Marchandise en route')
                onClose()
              },
            },
          )
        }
        footer={
          <Button type="submit" variant="main" disabled={!lines.length || !toStoreId} pending={send.isPending} className="flex-1">
            {lines.length ? `Envoyer ${plural(lines.length, 'article')}` : 'Choisissez des articles'}
          </Button>
        }
      >
        {(destinations.error ?? send.error) && <Alert>{(destinations.error ?? send.error)?.message}</Alert>}
        <Field label="Vers le magasin" hint="Le stock quitte ce magasin tout de suite. Il arrive là-bas quand l’équipe confirme la réception.">
          <select
            value={String(toStoreId || '')}
            onChange={(e) => {
              setChosen(e.target.value)
              setClientId(crypto.randomUUID())
            }}
            className={fieldClass}
          >
            {stores?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Note (facultatif)">
          <input maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} className={fieldClass} />
        </Field>
        <ItemPicker
          lines={lines}
          max={(item) => item.stock}
          onChange={(next) => {
            setLines(next)
            setClientId(crypto.randomUUID())
          }}
        />
      </SheetForm>
    </Sheet>
  )
}
