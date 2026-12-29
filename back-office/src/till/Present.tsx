import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useHasRight, useRight } from '../auth/rights'
import { lookupCard } from '../cards/cards'
import { ReadCard } from '../cards/TapZone'
import { type Code, LinkCode } from '../customers/PhoneLink'
import { api } from '../lib/api'
import { Button } from '../ui/Button'
import { Alert, Loading } from '../ui/messages'
import { Sheet } from '../ui/Sheet'
import { canScan, Scanner } from './Scanner'
import { type Buyer, useApprove } from './till'

/** What tells the API the customer is at the counter: their card, read now, or the PIN of someone who may change points. */
export type Proof = { customerToken: string } | { approverPin: string } | Record<string, never>

/** Already known: the seller may change points, or the customer was found by their card. Otherwise `null`, and `Present` asks. */
export function useKnownProof(buyer: Buyer | null): Proof | null {
  const free = useHasRight('customers')
  if (free) return {}
  return buyer?.token ? { customerToken: buyer.token } : null
}

/** Their card, the code « Payer » of their phone, or a responsible person's PIN. The API checks again: this only shows a mistake before the customer leaves. */
export function Present({ buyer, why, onProof }: { buyer: Buyer; why: string; onProof: (proof: Proof) => void }) {
  const vouch = useRight('customers')
  const approve = useApprove()
  const [scan, setScan] = useState(false)
  const [heard, setHeard] = useState('')
  const read = useMutation({
    mutationFn: async (token: string) => {
      if (token.startsWith('KW1.')) {
        // The phone's code is good once: what comes back proves the customer is here, for one sale.
        const tap = await api<{ customerId: number; token: string }>('/phone-taps', { method: 'POST', body: { code: token } })
        if (tap.customerId !== buyer.id) throw new Error(`Ce téléphone n’est pas celui de ${buyer.fullName}.`)
        return tap.token
      }
      const card = await lookupCard(token)
      if (card.customerId !== buyer.id) throw new Error(`Cette carte n’est pas celle de ${buyer.fullName}.`)
      if (card.status === 'blocked') throw new Error('Cette carte est bloquée.')
      return token
    },
    onSuccess: (customerToken) => onProof({ customerToken }),
  })
  const pin = ('approverPin' in vouch.body && vouch.body.approverPin) || ''
  return (
    <div className="grid gap-5">
      <p>
        {why}, {buyer.fullName} passe sa carte{canScan() && ' ou montre son téléphone'}.
      </p>
      <ReadCard disabled={read.isPending} onToken={read.mutate} />
      {canScan() && (
        <Button
          pending={read.isPending}
          onClick={() => {
            setHeard('')
            setScan(true)
          }}
        >
          Scanner son téléphone
        </Button>
      )}
      {scan && (
        <Scanner
          title="Scanner son téléphone"
          status={heard || 'Visez le code de l’écran « Payer » de son téléphone.'}
          onCode={(code) => {
            if (!code.startsWith('KW1.')) return setHeard('Ce n’est pas un code Kontwa. Le client ouvre « Payer ».')
            setScan(false)
            read.mutate(code)
          }}
          onClose={() => setScan(false)}
        />
      )}
      {read.error && <Alert>{read.error.message}</Alert>}
      {vouch.asksPin && (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (vouch.ready && !approve.isPending) approve.mutate({ rights: ['customers'], pin }, { onSuccess: () => onProof({ approverPin: pin }) })
          }}
          className="grid gap-5"
        >
          <p className="text-muted">Sans sa carte, un responsable autorise.</p>
          {vouch.field}
          {approve.error && <Alert>{approve.error.message}</Alert>}
          <Button type="submit" pending={approve.isPending} disabled={!vouch.ready}>
            Autoriser
          </Button>
        </form>
      )}
    </div>
  )
}

/** At the counter, without the owner: the customer is read, then their phone gets its code. Whoever links it can spend for them. */
export function PhoneSheet({ buyer, onClose }: { buyer: Buyer; onClose: () => void }) {
  const known = useKnownProof(buyer)
  const [proof, setProof] = useState<Proof | null>(null)
  const link = useMutation({ mutationFn: (body: Proof) => api<Code>(`/customers/${buyer.id}/phone-link`, { method: 'POST', body }) })
  const given = proof ?? known
  return (
    <Sheet title={`Le téléphone de ${buyer.fullName}`} onClose={onClose}>
      <div className="flex flex-col gap-5 px-7 py-6">
        {link.data ? (
          <div>
            <LinkCode code={link.data} />
          </div>
        ) : link.isPending ? (
          <Loading>Préparation du code…</Loading>
        ) : given ? (
          <>
            <p>Son téléphone, Android ou iPhone, lui montrera ses points et paiera quand il a oublié sa carte.</p>
            <Button variant="main" onClick={() => link.mutate(given)}>
              Afficher le code
            </Button>
          </>
        ) : (
          <Present
            buyer={buyer}
            why="Pour lier son téléphone"
            onProof={(next) => {
              setProof(next)
              link.mutate(next)
            }}
          />
        )}
        {link.error && <Alert>{link.error.message}</Alert>}
        <Button onClick={onClose}>Terminé</Button>
      </div>
    </Sheet>
  )
}
