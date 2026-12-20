import { useMutation } from '@tanstack/react-query'
import { Download, X } from 'lucide-react'
import { Fragment, useState } from 'react'
import { useMe } from '../auth/session'
import { AMOUNT, UNITS } from '../catalog/inputs'
import { download } from '../lib/api'
import { centsToText, formatAmount, formatDateTime, formatDay, formatHtg, formatQuantity, parseDecimal } from '../lib/format'
import { imageUrl } from '../lib/image'
import { useSendOnce } from '../lib/send-once'
import { toast } from '../lib/toast'
import { Receipt, ReceiptLine, ReceiptRule } from '../receipt/Receipt'
import { Button, buttonClass } from '../ui/Button'
import { fieldClass } from '../ui/fields'
import { Alert, Loading } from '../ui/messages'
import { PrintButton } from '../ui/PrintButton'
import { Sheet, SheetForm } from '../ui/Sheet'
import { OrderForm } from './OrderForm'
import { OrderOnPaper } from './OrderOnPaper'
import { OrderBadge } from './PurchasesPage'
import { type ExtraCost, type Order, type OrderLine, packsText, useOrder, useOrderAction, useReceive, whatsappLink } from './purchases'

export function OrderSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { data: order, error } = useOrder(id)
  const [mode, setMode] = useState<'read' | 'edit' | 'receive'>('read')
  if (order && mode === 'edit') return <OrderForm order={order} onClose={() => setMode('read')} />
  if (order && mode === 'receive') return <ReceiveSheet order={order} onClose={() => setMode('read')} />
  if (order) return <OrderPaper order={order} onClose={onClose} onMode={setMode} />
  return (
    <Sheet title="Commande" onClose={onClose}>
      <div className="p-7">{error ? <Alert>{error.message}</Alert> : <Loading>Chargement de la commande…</Loading>}</div>
    </Sheet>
  )
}

/** The order as a sheet of paper, and what can be done with it now. */
function OrderPaper({ order: o, onClose, onMode }: { order: Order; onClose: () => void; onMode: (mode: 'edit' | 'receive') => void }) {
  const store = useMe().data?.store
  const act = useOrderAction(o.id)
  const csv = useMutation({ mutationFn: () => download(`/purchase-orders/${o.id}/export`) })
  const run = (action: 'order' | 'close', message: string) => act.mutate(action, { onSuccess: () => toast(message) })
  const open = o.status === 'draft' || o.status === 'ordered'
  return (
    <Sheet title={`Commande n° ${o.id}`} onClose={onClose} wall>
      <div className="flex flex-1 flex-col gap-4 px-7 pb-7">
        {(act.error ?? csv.error) && <Alert>{(act.error ?? csv.error)?.message}</Alert>}
        <Receipt store={store?.name ?? ''} logo={imageUrl(store?.logoId ?? null)} detail={`Commande à ${o.supplierName}`}>
          <p className="mt-3 text-center">
            <OrderBadge order={o} />
          </p>
          <ReceiptRule />
          <dl>
            <ReceiptLine label="Préparée" value={formatDateTime(o.createdAt)} kind="small" />
            <ReceiptLine label="Par" value={o.createdBy} kind="small" />
            {o.expectedOn && <ReceiptLine label="Livraison prévue" value={formatDay(o.expectedOn)} kind="small" />}
          </dl>
          <ReceiptRule />
          <dl>
            {o.items.map((i) => (
              <ReceiptLine
                key={i.productId}
                label={`${packsText(i.packs, i.packSize, i.soldBy)} ${i.name}${o.partlyReceived && i.receivedPacks < i.packs ? ` (reçu : ${i.receivedPacks})` : ''}`}
                value={formatAmount(i.packs * i.packCostCents)}
              />
            ))}
          </dl>
          <ReceiptRule />
          <dl>
            <ReceiptLine label="Total prévu" value={formatAmount(o.totalCents)} kind="due" />
            {o.receipts.map((r) => (
              <Fragment key={r.id}>
                <ReceiptLine label={`Reçu ${formatDateTime(r.createdAt)}`} value={formatAmount(r.totalCents)} />
                {r.costs.map((c, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: two costs may carry the same name, and the list never changes
                  <ReceiptLine key={i} label={`+ ${c.label}`} value={formatAmount(c.amountCents)} kind="small" />
                ))}
              </Fragment>
            ))}
          </dl>
          {o.note && <p className="mt-4 text-center">« {o.note} »</p>}
        </Receipt>
        {o.status === 'draft' && (
          <>
            <Button variant="main" pending={act.isPending} onClick={() => run('order', 'Commande passée')}>
              C’est commandé
            </Button>
            <Button onClick={() => onMode('edit')}>Modifier</Button>
          </>
        )}
        {o.status === 'ordered' && (
          <Button variant="main" onClick={() => onMode('receive')}>
            Recevoir la marchandise
          </Button>
        )}
        {open && o.supplierPhone && (
          <a href={whatsappLink(o, store?.name ?? '')} target="_blank" rel="noreferrer" className={buttonClass('line')}>
            Écrire au fournisseur sur WhatsApp
          </a>
        )}
        <div className="flex flex-wrap gap-3 *:flex-1">
          <PrintButton page="size: A4; margin: 16mm">
            <OrderOnPaper order={o} store={store} />
          </PrintButton>
          <Button pending={csv.isPending} onClick={() => csv.mutate()}>
            <Download className="size-5" aria-hidden="true" />
            Exporter en CSV
          </Button>
        </div>
        {open && (
          <Button
            variant="danger-line"
            disabled={act.isPending}
            onClick={() => run('close', o.partlyReceived ? 'Commande terminée' : 'Commande annulée')}
          >
            {o.partlyReceived ? 'Le reste ne viendra pas' : 'Annuler la commande'}
          </Button>
        )}
      </div>
    </Sheet>
  )
}

type Arrived = { packs: string; cost: string }
type CostDraft = { key: number; label: string; amount: string }

/** The delivery note in hand: how many cases really came, at what price. Filled in with what was ordered. */
function ReceiveSheet({ order, onClose }: { order: Order; onClose: () => void }) {
  const waiting = order.items.filter((i) => i.receivedPacks < i.packs)
  const [arrived, setArrived] = useState<Record<number, Arrived>>(() =>
    Object.fromEntries(waiting.map((i) => [i.productId, { packs: String(i.packs - i.receivedPacks), cost: centsToText(i.packCostCents) }])),
  )
  const [extras, setExtras] = useState<CostDraft[]>([])
  const once = useSendOnce()
  const receive = useReceive(order.id)
  const costs: ExtraCost[] = extras
    .map((c) => ({ label: c.label.trim(), amountCents: parseDecimal(c.amount, 2) ?? 0 }))
    .filter((c) => c.label && c.amountCents > 0)
  const extraTotal = costs.reduce((sum, c) => sum + c.amountCents, 0)
  const items = waiting
    .map((i) => ({
      productId: i.productId,
      packs: parseDecimal(arrived[i.productId]?.packs ?? '', 0) ?? 0,
      packCostCents: parseDecimal(arrived[i.productId]?.cost ?? '', 2) ?? 0,
    }))
    .filter((i) => i.packs > 0)
  const total = items.reduce((sum, i) => sum + i.packs * i.packCostCents, 0)
  const set = (productId: number, change: Partial<Arrived>) => {
    setArrived({ ...arrived, [productId]: { packs: '', cost: '', ...arrived[productId], ...change } })
  }
  return (
    <Sheet title="Recevoir la marchandise" onClose={onClose}>
      <SheetForm
        onSubmit={() =>
          !receive.isPending &&
          items.length &&
          receive.mutate(
            { clientId: once.idFor({ items, costs }), items, costs },
            {
              onSuccess: () => {
                toast('Marchandise reçue, le stock est à jour')
                onClose()
              },
            },
          )
        }
        footer={
          <>
            <Button type="submit" variant="main" disabled={!items.length} pending={receive.isPending} className="flex-1">
              Mettre en rayon
            </Button>
            <Button onClick={onClose}>Retour</Button>
          </>
        }
      >
        {receive.error && <Alert>{receive.error.message}</Alert>}
        <p className="text-muted">
          Comptez les cartons et regardez la facture. Ce qui n’est pas arrivé reste attendu.
          <strong className="mt-2 block text-text">Total de la facture : {formatHtg(total)}</strong>
          {extraTotal > 0 && <span className="block">Avec les frais, la marchandise vous revient à {formatHtg(total + extraTotal)}.</span>}
        </p>
        <ul>
          {waiting.map((i) => (
            <ArrivedLine
              key={i.productId}
              line={i}
              value={arrived[i.productId] ?? { packs: '', cost: '' }}
              onChange={(change) => set(i.productId, change)}
            />
          ))}
        </ul>
        <ExtraCosts value={extras} onChange={setExtras} />
      </SheetForm>
    </Sheet>
  )
}

/** The truck, the customs, the porter. Shared between the items, so that the margin shown later is the real one. */
function ExtraCosts({ value, onChange }: { value: CostDraft[]; onChange: (value: CostDraft[]) => void }) {
  const edit = (key: number, change: Partial<CostDraft>) => onChange(value.map((c) => (c.key === key ? { ...c, ...change } : c)))
  const add = () => onChange([...value, { key: (value.at(-1)?.key ?? 0) + 1, label: value.length ? '' : 'Transport', amount: '' }])
  return (
    <fieldset>
      <legend className="font-semibold">Frais en plus de la facture</legend>
      <p className="mt-1 text-muted text-sm">Transport, douane : ils s’ajoutent au coût des articles, selon la valeur de chacun.</p>
      {value.map((c) => (
        <div key={c.key} className="mt-3 grid grid-cols-[1fr_1fr_auto] items-center gap-2.5">
          <input
            aria-label="Nom des frais"
            required
            maxLength={40}
            value={c.label}
            onChange={(e) => edit(c.key, { label: e.target.value })}
            className={`${fieldClass} px-2.5!`}
          />
          <input
            {...AMOUNT}
            required
            aria-label={`Montant de ${c.label || 'ces frais'}`}
            placeholder="HTG"
            value={c.amount}
            onChange={(e) => edit(c.key, { amount: e.target.value })}
            className={`${fieldClass} px-2.5! font-bold`}
          />
          <button
            type="button"
            onClick={() => onChange(value.filter((other) => other.key !== c.key))}
            aria-label={`Retirer ${c.label || 'ces frais'}`}
            className="grid size-11 place-items-center rounded-[10px] hover:bg-border"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>
      ))}
      {value.length < 10 && (
        <Button onClick={add} className="mt-3">
          Ajouter des frais
        </Button>
      )}
    </fieldset>
  )
}

function ArrivedLine({ line: i, value, onChange }: { line: OrderLine; value: Arrived; onChange: (change: Partial<Arrived>) => void }) {
  const packs = parseDecimal(value.packs, 0) ?? 0
  const left = i.packs - i.receivedPacks
  const small = `${fieldClass} mt-1 px-2.5! font-bold`
  return (
    <li className="border-border border-b py-3.5">
      <strong className="font-semibold">{i.name}</strong>
      <div className="mt-2 grid grid-cols-2 gap-2.5 text-sm">
        <label>
          Cartons arrivés sur {left}
          <input
            {...UNITS}
            value={value.packs}
            onChange={(e) => onChange({ packs: e.target.value })}
            aria-label={`Cartons arrivés de ${i.name}`}
            className={small}
          />
        </label>
        <label>
          Prix du carton
          <input
            {...AMOUNT}
            required
            value={value.cost}
            onChange={(e) => onChange({ cost: e.target.value })}
            aria-label={`Prix du carton de ${i.name}`}
            className={small}
          />
        </label>
      </div>
      <p className={`mt-2 text-sm ${packs > left ? 'font-semibold text-danger' : 'text-muted'}`}>
        {packs > left
          ? `Plus que commandé : il n’en reste que ${left} à recevoir.`
          : `+${formatQuantity(packs * i.packSize)}${i.soldBy === 'weight' ? ' kg' : ''} en rayon`}
      </p>
    </li>
  )
}
