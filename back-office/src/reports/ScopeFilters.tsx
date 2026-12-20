import { useMe } from '../auth/session'
import { useEmployees } from '../employees/employees'
import { Filter } from '../ui/fields'
import type { useFilters } from '../ui/useFilters'

/** Whose sales: one shop or all of them, the whole team or one seller. */
export function ScopeFilters({ params, set }: Pick<ReturnType<typeof useFilters>, 'params' | 'set'>) {
  const me = useMe().data
  const employees = useEmployees()
  const others = me?.stores.filter((s) => s.id !== me.store.id) ?? []
  return (
    <>
      {others.length > 0 && (
        <Filter label="Magasin" value={params.get('store') ?? ''} onChange={(store) => set({ store })}>
          <option value="">{me?.store.name}</option>
          <option value="all">Tous mes magasins</option>
          {others.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Filter>
      )}
      <Filter label="Vendeur" value={params.get('employeeId') ?? ''} onChange={(employeeId) => set({ employeeId })}>
        <option value="">Tous les vendeurs</option>
        {employees.data?.employees.map((e) => (
          <option key={e.id} value={e.id}>
            {e.fullName}
          </option>
        ))}
      </Filter>
    </>
  )
}

/** The chosen scope, as the API reads it. */
export function scopeOf(params: URLSearchParams) {
  const scope = new URLSearchParams()
  for (const name of ['store', 'employeeId']) {
    const value = params.get(name)
    if (value) scope.set(name, value)
  }
  return scope
}
