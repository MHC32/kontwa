import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell as BellIcon, PackageX, Receipt, Smartphone } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { formatDateTime } from '../lib/format'
import { canPush, pushIsOn, refreshPush, silencePush, turnPushOn } from '../lib/push'
import { Button } from '../ui/Button'
import { Loading } from '../ui/messages'
import { Sheet } from '../ui/Sheet'

type Notice = { id: number; kind: 'low_stock' | 'device' | 'refund'; text: string; createdAt: string; unread: boolean }

const COUNT = ['notifications', 'count']
const ICON = { low_stock: PackageX, device: Smartphone, refund: Receipt }
// Every open screen asks: one indexed count. Not in tests, where a timer would outlive them.
const EVERY = import.meta.env.MODE === 'test' ? false : 30_000

/** The bell of the back-office and of the web till: what changed in the shop, the same list as on the phone. */
export function Bell({ className }: { className: string }) {
  const [open, setOpen] = useState(false)
  const queryClient = useQueryClient()
  const count = useQuery({ queryKey: COUNT, queryFn: () => api<{ unread: number }>('/notifications/count'), refetchInterval: EVERY })
  const list = useQuery({ queryKey: ['notifications'], queryFn: () => api<{ notifications: Notice[] }>('/notifications'), enabled: open })
  const seen = useMutation({
    mutationFn: () => api<void>('/notifications/seen', { method: 'POST' }),
    onSuccess: () => queryClient.setQueryData(COUNT, { unread: 0 }),
  })
  const unread = count.data?.unread ?? 0
  useEffect(refreshPush, [])

  const show = () => {
    setOpen(true)
    if (unread > 0) seen.mutate() // the list still marks what was new when it was opened
  }
  return (
    <>
      <button
        type="button"
        onClick={show}
        aria-label={unread ? `Notifications, ${unread} nouvelles` : 'Notifications'}
        className={`relative ${className}`}
      >
        <BellIcon className="size-6" aria-hidden="true" />
        {unread > 0 && (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-strong px-1 font-bold text-[11px] text-on-strong"
          >
            {unread}
          </span>
        )}
      </button>
      {open && (
        <Sheet title="Notifications" onClose={() => setOpen(false)}>
          {canPush() && <PushChoice />}
          {list.isPending ? (
            <Loading className="p-7">Chargement…</Loading>
          ) : list.data?.notifications.length ? (
            <ul className="divide-y divide-border">
              {list.data.notifications.map((n) => {
                const Icon = ICON[n.kind]
                return (
                  <li key={n.id} className={`flex gap-3 px-7 py-4 ${n.unread ? 'bg-tint text-on-tint' : ''}`}>
                    <Icon className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
                    <p>
                      {n.text}
                      <span className="block text-muted text-sm">{formatDateTime(n.createdAt)}</span>
                    </p>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="p-7 text-muted">Rien de nouveau. Les ruptures de stock, les remboursements et les nouvelles caisses s’affichent ici.</p>
          )}
        </Sheet>
      )}
    </>
  )
}

/** On this browser, even when Kontwa is closed. */
function PushChoice() {
  const [on, setOn] = useState(pushIsOn)
  const change = useMutation({ mutationFn: () => (on ? silencePush(true) : turnPushOn()), onSuccess: () => setOn(!on) })
  return (
    <div className="border-border border-b px-7 pb-5">
      <p className="mb-3 text-muted">
        {on ? 'Cet appareil reçoit les notifications, même quand Kontwa est fermé.' : 'Recevez-les sur cet appareil, même quand Kontwa est fermé.'}
      </p>
      <Button pending={change.isPending} onClick={() => change.mutate()}>
        {on ? 'Ne plus les recevoir ici' : 'Activer sur cet appareil'}
      </Button>
      {change.error && (
        <p role="alert" className="mt-3 text-danger">
          {change.error.message}
        </p>
      )}
    </div>
  )
}
