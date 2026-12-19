import { Plus } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { ROLE_LABEL } from '../auth/session'
import { buttonClass, linkClass } from '../ui/Button'
import { Badge, Filter } from '../ui/fields'
import { Alert, Empty, Loading } from '../ui/messages'
import { Avatar } from '../ui/pictures'
import { type EmployeeRow, useEmployees } from './employees'

// ponytail: the whole team in one answer, filtered here; pages if a store ever has hundreds of employees.
export function EmployeesPage() {
  const [params, setParams] = useSearchParams()
  const employees = useEmployees()
  const status = params.get('status') === 'inactive' ? 'inactive' : 'active'
  const rows = employees.data?.employees.filter((e) => e.status === status)

  return (
    <section>
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-[clamp(2rem,3.3vw,2.9rem)] leading-[1.1]">Employés</h1>
        <Link to="/employes/nouveau" className={buttonClass('main')}>
          <Plus className="size-5" aria-hidden="true" />
          Nouvel employé
        </Link>
      </header>

      <div className="mt-7 w-full sm:w-56">
        <Filter label="Statut" value={status} onChange={(v) => setParams(v === 'inactive' ? { status: v } : {}, { replace: true })}>
          <option value="active">Actifs</option>
          <option value="inactive">Désactivés</option>
        </Filter>
      </div>

      <div className="mt-8">
        {employees.isPending && <Loading>Chargement de l’équipe…</Loading>}
        {employees.isError && <Alert className="mb-4">{employees.error.message}</Alert>}
        {rows?.length === 0 && <Empty>{status === 'active' ? 'Aucun employé actif.' : 'Aucun compte désactivé.'}</Empty>}
        {rows && rows.length > 0 && <EmployeesTable rows={rows} />}
      </div>
    </section>
  )
}

function EmployeesTable({ rows }: { rows: EmployeeRow[] }) {
  return (
    <table className="w-full text-left text-sm">
      <thead className="max-md:sr-only">
        <tr className="border-border border-b">
          {['Employé', 'Rôle', 'Caisse'].map((title) => (
            <th key={title} scope="col" className="px-3 pb-4 font-medium">
              {title}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((e) => (
          <tr key={e.id} className="border-border border-b hover:bg-surface max-md:grid max-md:grid-cols-[1fr_auto] max-md:items-center max-md:py-2">
            <td className="px-3 py-2 max-md:row-span-2 md:py-4">
              <div className="flex items-center gap-3">
                <Avatar name={e.fullName} />
                <Link to={`/employes/${e.id}`} className={linkClass}>
                  {e.fullName}
                </Link>
              </div>
            </td>
            <td className="px-3 py-1 text-muted max-md:text-right">{ROLE_LABEL[e.role]}</td>
            <td className="px-3 py-1 max-md:text-right">
              {e.status === 'inactive' ? (
                <Badge tone="muted">Désactivé</Badge>
              ) : e.hasPin ? (
                <Badge tone="success">PIN défini</Badge>
              ) : (
                <Badge tone="warning">Sans PIN</Badge>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
