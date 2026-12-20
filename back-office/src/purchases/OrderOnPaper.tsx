import { formatAmount, formatDay, formatQuantity } from '../lib/format'
import type { Order } from './purchases'

type OrderOnPaperProps = { order: Order; store: { name: string; address: string | null } | undefined }

/** The order on an office sheet, to hand to the driver or the supplier. Black on white whatever the colours of the screen. */
export function OrderOnPaper({ order: o, store }: OrderOnPaperProps) {
  const cell = 'border-black/30 border-b py-2 pr-3'
  const figure = `${cell} text-right whitespace-nowrap`
  return (
    <article className="bg-white text-[11pt] text-black leading-normal">
      <header className="flex justify-between gap-8">
        <p>
          <strong className="block text-[15pt]">{store?.name}</strong>
          {store?.address}
        </p>
        <p className="text-right">
          <strong className="block text-[15pt]">Commande n° {o.id}</strong>
          {formatDay(o.createdAt.slice(0, 10))}
        </p>
      </header>
      <p className="mt-8">
        Fournisseur : <strong>{o.supplierName}</strong> {o.supplierPhone}
        {o.expectedOn && <span className="block">Livraison prévue : {formatDay(o.expectedOn)}</span>}
      </p>
      <table className="mt-6 w-full text-left tabular-nums">
        <thead>
          <tr>
            {['Article', 'Cartons', 'Par carton', 'Prix du carton', 'Total HTG', 'Reçu'].map((title, i) => (
              <th key={title} scope="col" className={`border-black border-b-2 py-2 pr-3 ${i ? 'text-right' : ''}`}>
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {o.items.map((i) => (
            <tr key={i.productId} className="break-inside-avoid">
              <td className={cell}>{i.name}</td>
              <td className={figure}>{i.packs}</td>
              <td className={figure}>
                {formatQuantity(i.packSize)}
                {i.soldBy === 'weight' && ' kg'}
              </td>
              <td className={figure}>{formatAmount(i.packCostCents)}</td>
              <td className={figure}>{formatAmount(i.packs * i.packCostCents)}</td>
              {/* Filled in by hand when the goods arrive */}
              <td className={`${cell} w-20`} />
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-4 text-right text-[13pt]">
        Total prévu : <strong>{formatAmount(o.totalCents)} HTG</strong>
      </p>
      {o.note && <p className="mt-6">Note : {o.note}</p>}
      <p className="mt-16 flex justify-between">
        <span>Reçu par :</span>
        <span className="w-1/2">Signature :</span>
      </p>
    </article>
  )
}
