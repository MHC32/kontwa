import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { renderSVG } from 'uqr'
import { api } from '../lib/api'
import { formatDate, formatTime } from '../lib/format'
import { toast } from '../lib/toast'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { Alert } from '../ui/messages'
import type { CustomerDetail } from './customers'

export type Code = { code: string; expiresAt: string }

/** The phone the customer pays with. Linked here, face to face: whoever holds the code spends for them. */
export function PhoneLink({ customer: c, mayChange }: { customer: CustomerDetail; mayChange: boolean }) {
  const queryClient = useQueryClient()
  const [asked, setAsked] = useState<'link' | 'cut' | null>(null)
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['customer'] })
  const link = useMutation({ mutationFn: () => api<Code>(`/customers/${c.id}/phone-link`, { method: 'POST' }) })
  const cut = useMutation({ mutationFn: () => api(`/customers/${c.id}/phone-link`, { method: 'DELETE' }) })
  const close = () => {
    setAsked(null)
    refresh()
  }
  if (!mayChange && !c.phoneLinkedAt) return null
  return (
    <section>
      <h3 className="font-bold font-display text-xl">Son téléphone</h3>
      <p className="mt-1 text-muted">
        {c.phoneLinkedAt
          ? `Lié depuis le ${formatDate(c.phoneLinkedAt)} : ce client paie et suit ses points avec son téléphone.`
          : 'Avec son téléphone, Android ou iPhone, ce client voit ses points et paie quand il a oublié sa carte.'}
      </p>
      {mayChange && (
        <div className="mt-4 flex flex-wrap gap-3">
          <Button pending={link.isPending} onClick={() => link.mutate(undefined, { onSuccess: () => setAsked('link') })}>
            {c.phoneLinkedAt ? 'Lier un autre téléphone' : 'Lier un téléphone'}
          </Button>
          {c.phoneLinkedAt && (
            <Button variant="danger-line" onClick={() => setAsked('cut')}>
              Couper ce téléphone
            </Button>
          )}
        </div>
      )}
      {link.error && <Alert className="mt-3">{link.error.message}</Alert>}
      {asked === 'link' && link.data && (
        <Modal title={`Le téléphone de ${c.fullName}`} confirm="Terminé" ready pending={false} error={null} onClose={close} onSubmit={close}>
          <LinkCode code={link.data} />
        </Modal>
      )}
      {asked === 'cut' && (
        <Modal
          title="Couper ce téléphone ?"
          confirm="Couper"
          danger
          ready
          pending={cut.isPending}
          error={cut.error}
          onClose={close}
          onSubmit={() =>
            cut.mutate(undefined, {
              onSuccess: () => {
                toast('Téléphone coupé')
                close()
              },
            })
          }
        >
          <p className="mt-2">Il ne pourra plus payer pour {c.fullName}. Les points et la carte restent.</p>
        </Modal>
      )}
    </section>
  )
}

/** What the customer's phone reads: the code as a QR, and the eight letters to type when there is no camera. */
export function LinkCode({ code: { code, expiresAt } }: { code: Code }) {
  return (
    <>
      <p className="mt-2">
        Le client vise ce code avec l’appareil photo de son téléphone, ou « Scanner le code » dans l’app Kontwa. Sinon, les huit lettres.
      </p>
      {/* White in dark mode too: some phones do not read a light code on a dark page. */}
      <img
        src={`data:image/svg+xml,${encodeURIComponent(renderSVG(`${location.origin}/client/?code=${code}`, { ecc: 'M', border: 2 }))}`}
        alt="QR code à scanner par le client"
        className="mx-auto mt-5 size-56 rounded-[14px] bg-white"
      />
      <p className="mt-4 text-center font-bold font-mono text-3xl tracking-[.12em]">
        {code.slice(0, 4)} {code.slice(4)}
      </p>
      <p className="mt-2 text-center text-muted">
        Valable une fois, jusqu’à {formatTime(expiresAt)}. Sans appareil photo : {location.host}/client
      </p>
    </>
  )
}
