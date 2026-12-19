import { Navigate, useNavigate, useParams } from 'react-router'
import { useMe } from '../auth/session'
import { formatWhole, plural } from '../lib/format'
import { PageHeader } from '../ui/PageHeader'
import { Segmented } from '../ui/Segmented'
import { CountSheet, Counts, StartCount } from './Counts'
import { Movements } from './Movements'
import { useStockValue } from './stock'
import { NewTransferLink, NewTransferSheet, TransferSheet, Transfers } from './Transfers'

const SECTIONS = [
  { id: 'mouvements', label: 'Mouvements' },
  { id: 'transferts', label: 'Transferts' },
  { id: 'inventaires', label: 'Inventaires' },
] as const

/** Why the stock is what it is, and the two ways to put it right. */
export function StockPage() {
  const { section = 'mouvements', id } = useParams()
  const navigate = useNavigate()
  const value = useStockValue().data
  const several = (useMe().data?.stores.length ?? 1) > 1
  const current = SECTIONS.find((s) => s.id === section)
  if (!current) return <Navigate to="/stock" replace />
  const back = () => navigate(`/stock/${section}`)
  return (
    <section>
      <PageHeader
        title="Stock"
        action={section === 'transferts' && several ? <NewTransferLink /> : section === 'inventaires' ? <StartCount /> : undefined}
      >
        {value && (
          <>
            <strong>Vos rayons valent {formatWhole(value.costCents)} HTG à l’achat</strong>, et {formatWhole(value.retailCents)} HTG une fois vendus.
            {value.uncostedCount > 0 &&
              ` ${plural(value.uncostedCount, 'article')} sans coût d’achat ${value.uncostedCount > 1 ? 'ne comptent' : 'ne compte'} pas.`}
          </>
        )}
      </PageHeader>
      <div className="mt-7">
        <Segmented
          legend="Partie du stock"
          options={SECTIONS.map((s) => ({ ...s, count: s.id === 'transferts' ? value?.toReceiveCount || undefined : undefined }))}
          value={current.id}
          onChange={(next) => navigate(`/stock/${next}`)}
        />
      </div>
      {section === 'mouvements' && <Movements />}
      {section === 'transferts' && <Transfers several={several} />}
      {section === 'inventaires' && <Counts />}
      {section === 'transferts' && id && (id === 'nouveau' ? <NewTransferSheet onClose={back} /> : <TransferSheet key={id} id={id} onClose={back} />)}
      {section === 'inventaires' && id && <CountSheet key={id} id={id} onClose={back} />}
    </section>
  )
}
