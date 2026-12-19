import { useState } from 'react'
import { useMe } from '../auth/session'
import { formatAmount, formatDate, formatTime } from '../lib/format'
import { imageUrl } from '../lib/image'
import { Receipt, ReceiptLine, ReceiptPrinter, ReceiptRule } from '../receipt/Receipt'
import { Button } from '../ui/Button'
import { Alert, Loading } from '../ui/messages'
import { CloseDialog, MoveDialog } from './dialogs'
import { type Shift, useShift } from './shifts'

/** The drawer's story as the slip printed at closing: what went in, what went out, what should be left. */
export function ShiftReceipt({ id }: { id: string }) {
  const shift = useShift(id)
  const [dialog, setDialog] = useState<'move' | 'close' | null>(null)
  if (shift.isPending) return <Loading className="px-4 pt-12 text-center">Calcul de la caisse…</Loading>
  if (shift.isError) return <Alert className="mx-4 mt-12">{shift.error.message}</Alert>
  const close = () => setDialog(null)
  return (
    <>
      <ReceiptPrinter key={id}>
        <Slip shift={shift.data} />
      </ReceiptPrinter>
      {!shift.data.closedAt && (
        <div className="flex flex-col gap-3 px-4">
          <Button variant="main" onClick={() => setDialog('close')}>
            Compter et fermer
          </Button>
          <Button onClick={() => setDialog('move')}>Argent sans vente</Button>
        </div>
      )}
      {dialog === 'move' && <MoveDialog shift={shift.data} onClose={close} />}
      {dialog === 'close' && <CloseDialog shift={shift.data} onClose={close} />}
    </>
  )
}

function Slip({ shift: s }: { shift: Shift }) {
  const store = useMe().data?.store
  const { cash } = s
  // Lines at zero say nothing; the float always shows, it is where the count starts.
  const lines = [
    ['Ventes', cash.salesCents],
    ['Recharges de cartes', cash.cardsCents],
    ['Remboursements', -cash.refundsCents],
    ['Ventes annulées', -cash.cancelledCents],
  ] as const
  const others = s.payments.filter((p) => p.kind !== 'cash' && p.amountCents !== 0)
  return (
    <Receipt store={store?.name ?? ''} logo={imageUrl(store?.logoId ?? null)} detail={`Caisse de ${s.employeeName}`}>
      <ReceiptRule />
      <dl>
        <ReceiptLine label="Ouverte" value={`${formatDate(s.openedAt)}, ${formatTime(s.openedAt)}`} kind="small" />
        {s.closedAt && <ReceiptLine label="Fermée" value={`${formatDate(s.closedAt)}, ${formatTime(s.closedAt)}`} kind="small" />}
        {s.closedByName && s.closedByName !== s.employeeName && <ReceiptLine label="Par" value={s.closedByName} kind="small" />}
        <ReceiptLine label="Ventes" value={String(s.saleCount)} kind="small" />
      </dl>
      <ReceiptRule />
      <p className="font-bold">Espèces</p>
      <dl>
        <ReceiptLine label="Fond de caisse" value={formatAmount(s.floatCents)} />
        {lines.map(([label, cents]) => cents !== 0 && <ReceiptLine key={label} label={label} value={formatAmount(cents)} />)}
        {s.movements.map((m) => (
          <ReceiptLine key={m.id} label={m.reason} value={formatAmount(m.amountCents)} />
        ))}
      </dl>
      <ReceiptRule />
      <dl>
        <ReceiptLine label="Attendu" value={formatAmount(s.expectedCents)} kind={s.countedCents === null ? 'due' : 'strong'} />
        {s.countedCents !== null && s.gapCents !== null && (
          <>
            <ReceiptLine label="Compté" value={formatAmount(s.countedCents)} kind="strong" />
            <ReceiptLine
              label={s.gapCents < 0 ? 'Manque' : s.gapCents > 0 ? 'En trop' : 'Écart'}
              value={formatAmount(Math.abs(s.gapCents))}
              kind="due"
            />
          </>
        )}
      </dl>
      {s.note && <p className="mt-1 break-words text-[.84em] text-paper-muted">{s.note}</p>}
      {others.length > 0 && (
        <>
          <ReceiptRule />
          <p className="font-bold">Hors du tiroir</p>
          <dl>
            {others.map((p) => (
              <ReceiptLine key={p.name} label={p.name} value={formatAmount(p.amountCents)} />
            ))}
          </dl>
        </>
      )}
    </Receipt>
  )
}
