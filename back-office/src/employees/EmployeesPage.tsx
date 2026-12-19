import { Plus } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { ROLE_LABEL } from '../auth/session'
import { initials } from '../lib/format'
import { Badge, Filter } from '../ui/fields'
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
        <h1 className="font-semibold text-3xl">Employés</h1>
        <Link
          to="/employes/nouveau"
          className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 font-medium text-sm text-white hover:bg-primary-hover"
        >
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
        {employees.isPending && (
          <p role="status" className="text-muted">
            Chargement de l’équipe…
          </p>
        )}
        {employees.isError && (
          <p role="alert" className="mb-4 rounded-xl bg-danger-soft p-4 text-danger">
            {employees.error.message}
          </p>
        )}
        {rows?.length === 0 && (
          <p className="rounded-2xl border border-border border-dashed px-6 py-14 text-center text-muted">
            {status === 'active' ? 'Aucun employé actif.' : 'Aucun compte désactivé.'}
          </p>
        )}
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
          <tr
            key={e.id}
            className="border-border border-b hover:bg-surface-muted max-md:grid max-md:grid-cols-[1fr_auto] max-md:items-center max-md:py-2"
          >
            <td className="px-3 py-2 max-md:row-span-2 md:py-4">
              <div className="flex items-center gap-3">
                <span
                  className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-soft font-semibold text-primary text-xs dark:text-text"
                  aria-hidden="true"
                >
                  {initials(e.fullName)}
                </span>
                <Link to={`/employes/${e.id}`} className="font-medium text-primary hover:underline">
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
