import { useState } from 'react'
import { OFFICE_RIGHTS, RIGHT_LABEL, type Right, TILL_RIGHTS } from '../auth/rights'
import { useMe } from '../auth/session'
import { toast } from '../lib/toast'
import { Button } from '../ui/Button'
import { Alert, Loading } from '../ui/messages'
import { type ChosenRights, useRights, useSaveRights } from './settings'

const ROLES = [
  { id: 'seller', name: 'Vendeurs' },
  { id: 'manager', name: 'Gestionnaires' },
] as const

export function TeamRights() {
  const { data, error } = useRights()
  if (!data) return error ? <Alert>{error.message}</Alert> : <Loading>Chargement…</Loading>
  return <RightsForm saved={data} />
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x))

function RightsForm({ saved }: { saved: ChosenRights }) {
  const owner = useMe().data?.role === 'owner'
  const [draft, setDraft] = useState<Record<'seller' | 'manager', Right[]>>(saved)
  const save = useSaveRights()
  const changed = !same(draft.seller, saved.seller) || !same(draft.manager, saved.manager)
  const toggle = (role: 'seller' | 'manager', right: Right, on: boolean) =>
    setDraft({ ...draft, [role]: on ? [...draft[role], right] : draft[role].filter((r) => r !== right) })
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (!save.isPending) save.mutate(draft as ChosenRights, { onSuccess: () => toast('Droits enregistrés') })
      }}
    >
      <table className="w-full">
        <thead>
          <tr className="border-border border-b text-left">
            <th scope="col" className="pb-3 font-semibold">
              <span className="sr-only">Droit</span>
            </th>
            {ROLES.map((role) => (
              <th key={role.id} scope="col" className="w-[5.6rem] pb-3 text-center font-semibold text-sm sm:w-[7.5rem] sm:text-base">
                {role.name}
              </th>
            ))}
          </tr>
        </thead>
        {(
          [
            ['À la caisse', TILL_RIGHTS],
            ['Dans le back-office', OFFICE_RIGHTS],
          ] as const
        ).map(([place, rights]) => (
          <tbody key={place}>
            <tr>
              <th scope="colgroup" colSpan={3} className="pt-5 pb-1 text-left font-bold font-display text-lg">
                {place}
              </th>
            </tr>
            {rights.map((right) => (
              <tr key={right} className="border-border border-b">
                <th scope="row" className="py-3 pr-3 text-left font-normal leading-snug">
                  {RIGHT_LABEL[right]}
                </th>
                {ROLES.map((role) => (
                  <td key={role.id} className="text-center">
                    {role.id === 'seller' && rights === OFFICE_RIGHTS ? (
                      <span className="text-muted">
                        <span aria-hidden="true">–</span>
                        <span className="sr-only">Jamais</span>
                      </span>
                    ) : (
                      <input
                        type="checkbox"
                        aria-label={`${role.name} : ${RIGHT_LABEL[right].toLowerCase()}`}
                        checked={draft[role.id].includes(right)}
                        disabled={!owner}
                        onChange={(e) => toggle(role.id, right, e.target.checked)}
                        className="size-6 accent-strong"
                      />
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <p className="my-5 text-muted">
        À la caisse, une personne sans un droit peut quand même agir si un responsable tape son PIN. Les vendeurs n’ouvrent jamais le back-office.
      </p>
      {save.error && <Alert className="mb-5">{save.error.message}</Alert>}
      {owner ? (
        <Button type="submit" variant="main" pending={save.isPending} disabled={!changed}>
          Enregistrer les droits
        </Button>
      ) : (
        <p className="font-semibold">Seul le propriétaire change ces droits.</p>
      )}
    </form>
  )
}
