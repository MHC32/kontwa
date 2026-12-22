import { Nfc, Plus, ScanLine } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router'
import { useHasRight } from '../auth/rights'
import { formatHtg, formatWhole, plural } from '../lib/format'
import { buttonClass } from '../ui/Button'
import { Alert, Empty, Loading } from '../ui/messages'
import { PageHeader } from '../ui/PageHeader'
import { Segmented } from '../ui/Segmented'
import { useFilters } from '../ui/useFilters'
import { CardSheet, FindCardSheet, NewCardSheet } from './CardSheet'
import { useCards } from './cards'
import { PaySheet } from './PaySheet'
import { PlasticCard } from './PlasticCard'

export function CardsPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const mayChange = useHasRight('customers')
  const { params, set } = useFilters()
  const { data, error, isPending } = useCards()
  const status = params.get('status') === 'blocked' ? 'blocked' : 'active'
  const search = params.toString()
  const close = () => navigate({ pathname: '/cartes', search }, { replace: true })

  const active = data?.cards.filter((c) => c.status === 'active') ?? []
  const shown = data?.cards.filter((c) => c.status === status) ?? []

  return (
    <section>
      <PageHeader
        title="Cartes"
        action={
          <span className="flex flex-wrap gap-3">
            <Link to={{ pathname: '/cartes/lire', search }} className={buttonClass('line')}>
              <ScanLine className="size-5" aria-hidden="true" />
              Lire une carte
            </Link>
            {mayChange && (
              <Link to={{ pathname: '/cartes/nouvelle', search }} className={buttonClass('line')}>
                <Plus className="size-5" aria-hidden="true" />
                Nouvelle carte
              </Link>
            )}
            <Link to={{ pathname: '/cartes/encaisser', search }} className={buttonClass('main')}>
              <Nfc className="size-5" aria-hidden="true" />
              Encaisser
            </Link>
          </span>
        }
      >
        {data && data.cards.length > 0 && (
          <>
            <strong>{formatWhole(data.owedCents)} HTG sur les cartes de vos clients.</strong> Cet argent est déjà dans votre caisse ; il devient une
            vente quand le client paie avec sa carte.
          </>
        )}
      </PageHeader>

      {error && <Alert className="mt-8">{error.message}</Alert>}
      {isPending && <Loading className="mt-8">Chargement des cartes…</Loading>}

      {data?.cards.length === 0 && (
        <Empty title="Aucune carte pour l’instant">
          Créez une carte : le client la passe à la caisse pour être reconnu et payer avec ses points.
        </Empty>
      )}
      {data && data.cards.length > 0 && (
        <>
          <div className="mt-8">
            <Segmented
              legend="Statut"
              options={[
                { id: 'active', label: 'Actives', count: active.length },
                { id: 'blocked', label: 'Bloquées', count: data.cards.length - active.length },
              ]}
              value={status}
              onChange={(next) => set({ status: next === 'blocked' ? next : '' })}
            />
          </div>
          <ul className="mt-6 grid grid-cols-[repeat(auto-fill,minmax(min(290px,100%),1fr))] gap-6">
            {shown.map((card) => (
              <li key={card.id}>
                <Link
                  to={{ pathname: `/cartes/${card.id}`, search }}
                  preventScrollReset
                  className="block rounded-[18px] transition-transform hover:-translate-y-[5px]"
                >
                  <PlasticCard card={card} />
                  <span className="mt-3 flex items-baseline justify-between gap-3 px-1">
                    <span className="text-muted">Solde</span>
                    <strong className="shrink-0 font-display text-lg tabular-nums">{formatHtg(card.balanceCents)}</strong>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {shown.length === 0 && <Empty title={status === 'blocked' ? 'Aucune carte bloquée' : 'Aucune carte active'} />}
          {data.cards.length >= 200 && <p className="mt-6 text-muted">{plural(200, 'carte')} affichées, les plus récentes.</p>}
        </>
      )}

      {id === 'nouvelle' ? (
        <NewCardSheet onClose={close} />
      ) : id === 'lire' ? (
        <FindCardSheet onClose={close} onFound={(cardId) => navigate({ pathname: `/cartes/${cardId}`, search }, { replace: true })} />
      ) : id === 'encaisser' ? (
        <PaySheet onClose={close} />
      ) : (
        id && <CardSheet key={id} id={id} onClose={close} />
      )}
    </section>
  )
}
