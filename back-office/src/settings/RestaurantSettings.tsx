import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useCategories } from '../catalog/catalog'
import { plural } from '../lib/format'
import { toast } from '../lib/toast'
import { Button, linkClass } from '../ui/Button'
import { Check, Field, fieldClass, Switch } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { Alert, Loading } from '../ui/messages'
import {
  byRoom,
  type DiningTable,
  nextTables,
  type Restaurant,
  type Station,
  useAddTables,
  useRemove,
  useRestaurant,
  useSaveStation,
  useSaveTable,
  useSwitchRestaurant,
} from './restaurant'

type Open = 'tables' | 'station' | { table: DiningTable } | { station: Station } | null

/** Off, a shop sees nothing of it. On, the rooms and the places where the orders are made. */
export function RestaurantSettings() {
  const { data, error } = useRestaurant()
  const change = useSwitchRestaurant()
  const [open, setOpen] = useState<Open>(null)
  const close = () => setOpen(null)
  if (!data) return error ? <Alert>{error.message}</Alert> : <Loading>Chargement…</Loading>
  return (
    <>
      {change.error && <Alert className="mb-4">{change.error.message}</Alert>}
      <div className="flex items-center justify-between gap-5">
        <p>
          <strong>Ce magasin est un restaurant ou un bar</strong>
          <span className="block text-muted">
            {data.enabled ? 'La caisse propose les tables, le service et la cuisine.' : 'La caisse vend comme dans une boutique.'}
          </span>
        </p>
        <Switch
          label="Ce magasin est un restaurant ou un bar"
          checked={change.isPending ? change.variables : data.enabled}
          disabled={change.isPending}
          onChange={(on) => change.mutate(on, { onSuccess: () => toast(on ? 'Restaurant activé' : 'Restaurant désactivé') })}
        />
      </div>
      {data.enabled && (
        <>
          <h3 className="mt-8 text-lg">Salles et tables</h3>
          <Rooms tables={data.tables} onEdit={(table) => setOpen({ table })} />
          <Button onClick={() => setOpen('tables')}>
            <Plus className="size-5" aria-hidden="true" />
            Ajouter des tables
          </Button>

          <h3 className="mt-8 text-lg">Où les commandes sont préparées</h3>
          <Stations stations={data.stations} onEdit={(station) => setOpen({ station })} />
          <Button onClick={() => setOpen('station')}>
            <Plus className="size-5" aria-hidden="true" />
            Ajouter un poste
          </Button>
        </>
      )}
      {open === 'tables' && <AddTables restaurant={data} onClose={close} />}
      {open === 'station' && <StationDialog station={undefined} stations={data.stations} onClose={close} />}
      {typeof open === 'object' && open && 'table' in open && <TableDialog table={open.table} onClose={close} />}
      {typeof open === 'object' && open && 'station' in open && <StationDialog station={open.station} stations={data.stations} onClose={close} />}
    </>
  )
}

function Rooms({ tables, onEdit }: { tables: DiningTable[]; onEdit: (table: DiningTable) => void }) {
  if (!tables.length) return <p className="mt-1.5 mb-5 text-muted">Aucune table : les commandes portent un nom, choisi à la caisse.</p>
  return (
    <dl className="mt-3 mb-5 grid gap-4">
      {byRoom(tables).map(([room, inside]) => (
        <div key={room}>
          <dt className="font-semibold">{room}</dt>
          <dd className="mt-2 flex flex-wrap gap-2">
            {inside.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onEdit(t)}
                aria-label={`Modifier ${t.name}`}
                className="rounded-[10px] border-2 border-border px-3 py-1.5 hover:border-strong"
              >
                {t.name}
              </button>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function Stations({ stations, onEdit }: { stations: Station[]; onEdit: (station: Station) => void }) {
  const categories = useCategories().data?.categories ?? []
  if (!stations.length) return <p className="mt-1.5 mb-5 text-muted">Aucun poste : rien ne part en cuisine. Exemple : Cuisine, Bar, Grill.</p>
  return (
    <ul className="mt-1 mb-5">
      {stations.map((s) => (
        <li key={s.id} className="flex items-center justify-between gap-5 border-border border-b py-3.5">
          <p className="min-w-0">
            <strong>{s.name}</strong>
            <span className="block text-muted">
              {categories
                .filter((c) => s.categoryIds.includes(c.id))
                .map((c) => c.name)
                .join(', ') || 'Ne reçoit aucune catégorie'}
            </span>
          </p>
          <button type="button" onClick={() => onEdit(s)} aria-label={`Modifier ${s.name}`} className={linkClass}>
            Modifier
          </button>
        </li>
      ))}
    </ul>
  )
}

const done = (message: string, onClose: () => void) => ({
  onSuccess: () => {
    toast(message)
    onClose()
  },
})

function AddTables({ restaurant, onClose }: { restaurant: Restaurant; onClose: () => void }) {
  const [room, setRoom] = useState(restaurant.tables.at(-1)?.room ?? 'Salle')
  const [count, setCount] = useState('6')
  const add = useAddTables()
  const many = Number(count)
  const valid = Number.isInteger(many) && many >= 1 && many <= 60
  const names = valid ? nextTables(restaurant.tables, many) : []
  return (
    <Modal
      title="Ajouter des tables"
      confirm={valid ? `Ajouter ${plural(many, 'table')}` : 'Ajouter'}
      ready={valid && room.trim() !== ''}
      pending={add.isPending}
      error={add.error}
      onClose={onClose}
      onSubmit={() => add.mutate({ room: room.trim(), names }, done('Tables ajoutées', onClose))}
    >
      <div className="mt-5 grid gap-5 sm:grid-cols-[minmax(0,1fr)_8rem]">
        <Field label="Salle" hint={valid ? (many > 1 ? `De ${names[0]} à ${names.at(-1)}.` : `${names[0]}.`) : 'De 1 à 60 tables à la fois.'}>
          <input maxLength={30} placeholder="Terrasse" value={room} onChange={(e) => setRoom(e.target.value)} className={fieldClass} />
        </Field>
        <Field label="Combien ?">
          <input inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value)} className={fieldClass} />
        </Field>
      </div>
    </Modal>
  )
}

function TableDialog({ table, onClose }: { table: DiningTable; onClose: () => void }) {
  const [room, setRoom] = useState(table.room)
  const [name, setName] = useState(table.name)
  const save = useSaveTable(table.id)
  const remove = useRemove('tables')
  return (
    <Modal
      title={`Modifier ${table.name}`}
      confirm="Enregistrer"
      ready={room.trim() !== '' && name.trim() !== ''}
      pending={save.isPending || remove.isPending}
      error={save.error ?? remove.error}
      onClose={onClose}
      onSubmit={() => save.mutate({ room: room.trim(), name: name.trim() }, done('Table enregistrée', onClose))}
    >
      <div className="mt-5 grid gap-5">
        <Field label="Nom">
          <input maxLength={40} value={name} onChange={(e) => setName(e.target.value)} className={fieldClass} />
        </Field>
        <Field label="Salle">
          <input maxLength={30} value={room} onChange={(e) => setRoom(e.target.value)} className={fieldClass} />
        </Field>
        <button
          type="button"
          disabled={remove.isPending}
          onClick={() => remove.mutate(table.id, done('Table retirée', onClose))}
          className={`${linkClass} justify-self-start text-danger`}
        >
          Retirer cette table
        </button>
      </div>
    </Modal>
  )
}

function StationDialog({ station, stations, onClose }: { station: Station | undefined; stations: Station[]; onClose: () => void }) {
  const categories = useCategories()
  const [name, setName] = useState(station?.name ?? '')
  const [categoryIds, setCategoryIds] = useState(station?.categoryIds ?? [])
  const save = useSaveStation(station?.id)
  const remove = useRemove('stations')
  const elsewhere = (id: number) => stations.find((s) => s.id !== station?.id && s.categoryIds.includes(id))?.name
  return (
    <Modal
      title={station ? `Modifier ${station.name}` : 'Ajouter un poste'}
      confirm="Enregistrer"
      ready={name.trim() !== ''}
      pending={save.isPending || remove.isPending}
      error={save.error ?? remove.error ?? categories.error}
      onClose={onClose}
      onSubmit={() => save.mutate({ name: name.trim(), categoryIds }, done('Poste enregistré', onClose))}
    >
      <div className="mt-5 grid gap-5">
        <Field label="Nom">
          <input maxLength={30} placeholder="Cuisine" value={name} onChange={(e) => setName(e.target.value)} className={fieldClass} />
        </Field>
        <fieldset className="grid gap-2.5">
          <legend className="mb-2 font-semibold">Ce qu’on y prépare</legend>
          {categories.data?.categories.length === 0 && <p className="text-muted">Créez d’abord vos catégories, dans les articles.</p>}
          {categories.data?.categories.map((c) => (
            <Check
              key={c.id}
              label={elsewhere(c.id) ? `${c.name} (pour l’instant : ${elsewhere(c.id)})` : c.name}
              checked={categoryIds.includes(c.id)}
              onChange={(on) => setCategoryIds(on ? [...categoryIds, c.id] : categoryIds.filter((id) => id !== c.id))}
            />
          ))}
        </fieldset>
        {station && (
          <button
            type="button"
            disabled={remove.isPending}
            onClick={() => remove.mutate(station.id, done('Poste retiré', onClose))}
            className={`${linkClass} justify-self-start text-danger`}
          >
            Retirer ce poste et ses commandes en cours
          </button>
        )}
      </div>
    </Modal>
  )
}
