import { LogIn, LogOut } from 'lucide-react'
import { isForgotten } from '../employees/hours'
import { formatMinutes, formatTime } from '../lib/format'
import { toast } from '../lib/toast'
import { Button } from '../ui/Button'
import { Alert } from '../ui/messages'
import { useClock, usePunch } from './till'

/** Arriving and leaving, under one's own PIN. Nothing to do with the drawer: someone may work without selling. */
export function MyHours() {
  const clock = useClock()
  const punch = usePunch()
  const open = clock.data?.open
  const press = () =>
    !punch.isPending && punch.mutate(open ? 'out' : 'in', { onSuccess: () => toast(open ? 'Départ enregistré' : 'Arrivée enregistrée') })
  if (!clock.data) return clock.error ? <Alert>{clock.error.message}</Alert> : null
  const forgotten = open && isForgotten(open.inAt)
  return (
    <section aria-label="Mes heures" className="grid gap-3 border-border border-b pb-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p>
          <strong className="block">{open ? `Au travail depuis ${formatTime(open.inAt)}` : 'Arrivée pas encore pointée'}</strong>
          <span className="text-muted">{formatMinutes(clock.data.todayMinutes)} aujourd’hui</span>
        </p>
        <Button pending={punch.isPending} onClick={press}>
          {open ? <LogOut className="size-5" aria-hidden="true" /> : <LogIn className="size-5" aria-hidden="true" />}
          {open ? 'Pointer mon départ' : 'Pointer mon arrivée'}
        </Button>
      </div>
      {forgotten && (
        <p className="rounded-[10px] bg-warning-soft px-4 py-3 font-semibold text-warning">
          Vous avez oublié de pointer votre dernier départ. Pointez-le, puis demandez à un responsable de corriger l’heure.
        </p>
      )}
      {punch.error && <Alert>{punch.error.message}</Alert>}
    </section>
  )
}
