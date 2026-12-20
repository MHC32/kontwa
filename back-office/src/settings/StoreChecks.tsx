import { useMe } from '../auth/session'
import { Check } from '../ui/fields'

type StoreChecksProps = { legend: string; storeIds: number[]; onChange: (storeIds: number[]) => void }

/** In which shops something applies. Not asked to someone who has only one. */
export function StoreChecks({ legend, storeIds, onChange }: StoreChecksProps) {
  const stores = useMe().data?.stores ?? []
  if (stores.length < 2) return null
  return (
    <fieldset className="grid gap-2.5">
      <legend className="mb-2 font-semibold">{legend}</legend>
      {stores.map((s) => (
        <Check
          key={s.id}
          label={s.name}
          checked={storeIds.includes(s.id)}
          onChange={(on) => onChange(on ? [...storeIds, s.id] : storeIds.filter((id) => id !== s.id))}
        />
      ))}
    </fieldset>
  )
}
