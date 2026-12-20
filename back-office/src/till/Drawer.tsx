import { useState } from 'react'
import { formatHtg, formatTime, plural } from '../lib/format'
import { CloseDialog, gapWords, MoveDialog, OpenDialog } from '../shifts/dialogs'
import { useMyShift, useShift } from '../shifts/shifts'
import { Button } from '../ui/Button'
import { Alert, Loading } from '../ui/messages'
import { Sheet } from '../ui/Sheet'
import type { Seller } from './device'
import { MyHours } from './MyHours'

/** The seller's own drawer: opened with a float, counted at the end. */
export function Drawer({ seller, onClose }: { seller: Seller; onClose: () => void }) {
  const mine = useMyShift()
  const [dialog, setDialog] = useState<'open' | 'move' | 'close' | null>(null)
  const [closing, setClosing] = useState<string>() // the drawer being closed, to show its result afterwards
  const closed = useShift(closing).data
  const shift = mine.data?.shift
  const end = () => setDialog(null)
  return (
    <Sheet title="Ma caisse" onClose={onClose}>
      <div className="flex flex-col gap-5 px-7 py-6">
        <MyHours />
        {mine.error && <Alert>{mine.error.message}</Alert>}
        {mine.isPending && <Loading>Chargement…</Loading>}
        {mine.data && !shift && (
          <>
            {closed?.closedAt && (
              <section className="rounded-[14px] bg-wall p-5 text-on-wall">
                <strong className="block font-display text-2xl">{gapWords(closed.gapCents ?? 0)}</strong>
                <p className="text-on-soft">
                  Attendu {formatHtg(closed.expectedCents)}, compté {formatHtg(closed.countedCents ?? 0)}.
                </p>
              </section>
            )}
            <p className="text-muted">Aucune caisse ouverte à votre nom. Comptez la monnaie de départ, puis ouvrez.</p>
            <Button variant="main" onClick={() => setDialog('open')}>
              Ouvrir ma caisse
            </Button>
          </>
        )}
        {shift && (
          <>
            <p>
              <strong className="block font-display text-2xl">Ouverte depuis {formatTime(shift.openedAt)}</strong>
              <span className="text-muted">
                Fond de caisse {formatHtg(shift.floatCents)}, {plural(shift.saleCount, 'vente')}.
              </span>
            </p>
            {shift.movements.length > 0 && (
              <ul>
                {shift.movements.map((m) => (
                  <li key={m.id} className="flex justify-between gap-4 border-border border-b py-2.5">
                    {m.reason}
                    <strong className="whitespace-nowrap tabular-nums">{formatHtg(m.amountCents)}</strong>
                  </li>
                ))}
              </ul>
            )}
            <Button onClick={() => setDialog('move')}>Argent sans vente</Button>
            <Button
              variant="main"
              onClick={() => {
                setClosing(String(shift.id))
                setDialog('close')
              }}
            >
              Compter et fermer
            </Button>
          </>
        )}
      </div>
      {dialog === 'open' && <OpenDialog onClose={end} onOpened={end} />}
      {dialog === 'move' && shift && <MoveDialog shift={shift} onClose={end} />}
      {dialog === 'close' && shift && <CloseDialog shift={{ ...shift, employeeName: seller.fullName }} onClose={end} />}
    </Sheet>
  )
}
