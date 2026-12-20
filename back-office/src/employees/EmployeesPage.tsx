import { Clock, Plus } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router'
import { type Me, ROLE_LABEL, useMe } from '../auth/session'
import { formatWhole, initials, plural } from '../lib/format'
import { periodRange } from '../lib/period'
import { buttonClass } from '../ui/Button'
import { Badge } from '../ui/fields'
import { Alert, Empty, Loading } from '../ui/messages'
import { PageHeader } from '../ui/PageHeader'
import { Segmented } from '../ui/Segmented'
import { useFilters } from '../ui/useFilters'
import { EmployeeSheet } from './EmployeeSheet'
import { type EmployeeRow, type SellerSales, useEmployees, useTeamSales } from './employees'

// ponytail: the whole team in one answer, filtered here; pages if a store ever has hundreds of employees.
export function EmployeesPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { params, set } = useFilters()
  const me = useMe().data
  const employees = useEmployees()
  const { from, to } = periodRange('7d')
  const sales = useTeamSales(from, to, me?.rights.includes('reports') ?? false)

  const team = employees.data?.employees
  const active = team?.filter((e) => e.status === 'active')
  const status = params.get('status') === 'inactive' ? 'inactive' : 'active'
  const search = params.toString()

  return (
    <section>
      <PageHeader
        title="Employés"
        action={
          <div className="flex flex-wrap gap-3">
            <Link to="/employes/heures" className={buttonClass('line')}>
              <Clock className="size-5" aria-hidden="true" />
              Heures de travail
            </Link>
            <Link to={{ pathname: '/employes/nouveau', search }} className={buttonClass('main')}>
              <Plus className="size-5" aria-hidden="true" />
              Nouvel employé
            </Link>
          </div>
        }
      >
        {active && <TeamSentence active={active} />}
      </PageHeader>

      {(employees.error ?? sales.error) && <Alert className="mt-8">{(employees.error ?? sales.error)?.message}</Alert>}
      {employees.isPending && <Loading className="mt-8">Chargement de l’équipe…</Loading>}

      {team && sales.data && <SalesSplit team={team} sales={sales.data.employees} />}
      {team && active && (
        <>
          <div className="mt-10 flex flex-wrap items-center justify-between gap-4">
            <h2 className="text-[1.35rem]">L’équipe</h2>
            <Segmented
              legend="Statut"
              options={[
                { id: 'active', label: 'Actifs', count: active.length },
                { id: 'inactive', label: 'Désactivés', count: team.length - active.length },
              ]}
              value={status}
              onChange={(next) => set({ status: next === 'inactive' ? next : '' })}
            />
          </div>
          <ul className="mt-5 grid grid-cols-[repeat(auto-fill,minmax(min(270px,100%),1fr))] gap-6">
            {team
              .filter((e) => e.status === status)
              .map((e) => (
                <li key={e.id}>
                  <Link
                    to={{ pathname: `/employes/${e.id}`, search }}
                    preventScrollReset
                    className="block h-full rounded-[18px] transition-transform hover:-translate-y-[5px]"
                  >
                    <IdCard
                      employee={e}
                      store={workplace(e, me)}
                      own={e.id === me?.id}
                      sales={sales.data && (sales.data.employees.find((s) => s.employeeId === e.id) ?? { saleCount: 0, netCents: 0 })}
                    />
                  </Link>
                </li>
              ))}
          </ul>
          {status === 'inactive' && active.length === team.length && (
            <Empty title="Aucun compte désactivé">Désactiver un compte ferme son accès sans effacer ses tickets.</Empty>
          )}
        </>
      )}

      {id && <EmployeeSheet key={id} id={id} onClose={() => navigate({ pathname: '/employes', search }, { replace: true })} />}
    </section>
  )
}

/** What the badge says at the top: the shop, or how many of them. */
function workplace(employee: EmployeeRow, me: Me | null | undefined) {
  if (!me) return ''
  if (me.stores.length < 2) return me.store.name
  if (employee.role === 'owner') return 'Tous les magasins'
  const names = me.stores.filter((s) => employee.storeIds.includes(s.id)).map((s) => s.name)
  return names.length > 1 ? `${names.length} magasins` : (names[0] ?? '')
}

function TeamSentence({ active }: { active: EmployeeRow[] }) {
  const without = active.filter((e) => !e.hasPin).map((e) => e.fullName)
  return (
    <>
      <strong>{plural(active.length, 'personne')} dans l’équipe.</strong>{' '}
      {without.length === 0
        ? 'Chacun a son PIN pour la caisse.'
        : `${without.join(', ')} ${without.length > 1 ? 'n’ont' : 'n’a'} pas encore de PIN pour la caisse.`}
    </>
  )
}

/** One bar for the whole store, cut between its sellers. */
function SalesSplit({ team, sales }: { team: EmployeeRow[]; sales: SellerSales[] }) {
  const sellers = sales.filter((s) => s.netCents > 0) // a week of refunds only has no share to draw
  const total = sellers.reduce((sum, s) => sum + s.netCents, 0)
  return (
    <section className="mt-9">
      <h2 className="text-[1.35rem]">Qui a vendu cette semaine</h2>
      {sellers.length === 0 && <p className="mt-2 text-muted">Aucune vente ces 7 derniers jours.</p>}
      <div aria-hidden="true" className="mt-4 mb-3 flex gap-1 overflow-hidden rounded-lg">
        {sellers.map((s) => (
          <span key={s.employeeId} className="h-[34px] bg-bar first:bg-accent" style={{ flex: s.netCents }} />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-1 gap-y-3 tabular-nums">
        {sellers.map((s) => (
          <li key={s.employeeId} className="min-w-36" style={{ flex: `${s.netCents} 1 0` }}>
            <strong className="block">{team.find((e) => e.id === s.employeeId)?.fullName}</strong>
            <span className="text-muted max-md:text-sm">
              {formatWhole(s.netCents)} HTG, {Math.round((s.netCents / total) * 100)} %
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

type IdCardProps = { employee: EmployeeRow; store: string; own: boolean; sales: Pick<SellerSales, 'saleCount' | 'netCents'> | undefined }

/** The badge an employee would wear, with the week's work on it. */
function IdCard({ employee: e, store, own, sales }: IdCardProps) {
  const inactive = e.status === 'inactive'
  const rate = e.commissionRate
  const commission = rate === null ? 'Privée' : rate === 0 ? 'Aucune' : sales && formatWhole(Math.max(0, sales.netCents) * (rate / 100))
  const facts = [
    ['Ventes', sales?.saleCount],
    ['Encaissé', sales && formatWhole(sales.netCents)],
    ['Commission', commission],
  ]
  return (
    <span className="flex h-full flex-col items-center overflow-hidden rounded-[18px] border border-border bg-surface pb-5 text-center">
      <span className={`w-full px-4 pt-3 pb-12 font-bold font-display ${inactive ? 'bg-border' : 'bg-wall text-on-wall'}`}>
        <span aria-hidden="true" className="mx-auto mb-2.5 block h-[11px] w-16 rounded-md bg-bg" />
        {store}
      </span>
      <span
        aria-hidden="true"
        className={`-mt-[42px] grid size-21 shrink-0 place-items-center rounded-full border-[5px] border-surface font-display font-extrabold text-[1.75rem] ${
          inactive ? 'bg-border' : 'bg-tint text-on-tint'
        }`}
      >
        {initials(e.fullName)}
      </span>
      <strong className="mt-2 px-3 font-display text-[1.4rem] leading-tight">{e.fullName}</strong>
      <span className="text-muted">
        {ROLE_LABEL[e.role]}
        {own && ', c’est vous'}
      </span>
      <span className="my-4 mt-auto grid w-full grid-cols-3 px-3 pt-4 tabular-nums">
        {facts.map(([label, value]) => (
          <span key={label} className="text-muted text-sm">
            {label}
            <strong className="block text-[17px] text-text">{value ?? '…'}</strong>
          </span>
        ))}
      </span>
      <span>
        {inactive ? (
          <Badge tone="muted">Désactivé</Badge>
        ) : e.hasPin ? (
          <Badge tone="success">PIN défini</Badge>
        ) : (
          <Badge tone="warning">PIN à choisir</Badge>
        )}
      </span>
    </span>
  )
}
