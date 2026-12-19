import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useMe } from '../auth/session'
import { formatWhole, plural } from '../lib/format'
import { imageUrl } from '../lib/image'
import { toast } from '../lib/toast'
import { Awning } from '../ui/Awning'
import { Button } from '../ui/Button'
import { Badge, Field, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { Alert, Loading } from '../ui/messages'
import { PageHeader } from '../ui/PageHeader'
import { StoreLogo } from '../ui/pictures'
import { type StoreToday, useCreateStore, useOpenStore, useStores } from './stores'

export function StoresPage() {
  const me = useMe().data
  const { data, error, isPending } = useStores()
  const [creating, setCreating] = useState(false)
  const stores = data?.stores
  const total = stores?.reduce((sum, s) => sum + s.netCents, 0) ?? 0
  return (
    <section>
      <PageHeader
        title="Magasins"
        action={
          me?.role === 'owner' && (
            <Button variant="main" onClick={() => setCreating(true)}>
              <Plus className="size-5" aria-hidden="true" />
              Nouveau magasin
            </Button>
          )
        }
      >
        {stores && (
          <>
            <strong>
              {formatWhole(total)} HTG encaissés aujourd’hui{stores.length > 1 && ` dans ${stores.length} magasins`}.
            </strong>{' '}
            Les articles et les cartes des clients sont communs ; chaque magasin a son stock, sa caisse et ses prix.
          </>
        )}
      </PageHeader>
      {error && <Alert className="mt-8">{error.message}</Alert>}
      {isPending && <Loading className="mt-8">Chargement des magasins…</Loading>}
      <ul className="mt-9 grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-7">
        {stores?.map((s) => (
          <li key={s.id}>
            <Shopfront store={s} open={s.id === me?.store.id} />
          </li>
        ))}
      </ul>
      {creating && <NewStoreDialog onClose={() => setCreating(false)} />}
    </section>
  )
}

/** A shop seen from the street: its awning, its sign, and how the day is going inside. */
function Shopfront({ store, open }: { store: StoreToday; open: boolean }) {
  const openStore = useOpenStore()
  return (
    <article className="flex h-full flex-col overflow-hidden rounded-b-[18px] border border-border border-t-0 bg-surface">
      <Awning className="h-[42px]" />
      <div className="flex flex-1 flex-col p-5">
        <header className="flex items-center gap-3.5">
          <StoreLogo name={store.name} src={imageUrl(store.logoId)} />
          <div className="min-w-0 flex-1">
            <h2 className="text-[1.35rem] leading-tight">{store.name}</h2>
            <p className="truncate text-muted">{store.address || 'Sans adresse'}</p>
          </div>
        </header>
        <p className="mt-5 text-muted">
          Aujourd’hui
          <strong className="block font-display font-extrabold text-[2rem] text-text leading-tight tabular-nums">
            {formatWhole(store.netCents)} HTG
          </strong>
          {plural(store.saleCount, 'vente')}, {plural(store.employeeCount, 'personne')} dans l’équipe
        </p>
        <footer className="mt-auto flex items-center justify-between gap-3 pt-5">
          <Badge tone={store.lowCount ? 'warning' : 'success'}>
            {store.lowCount ? `${plural(store.lowCount, 'article')} à commander` : 'Rayons remplis'}
          </Badge>
          {open ? (
            <strong className="py-3">Vous êtes ici</strong>
          ) : (
            <Button onClick={() => openStore(store.id, '/')} aria-label={`Ouvrir ${store.name}`}>
              Ouvrir
            </Button>
          )}
        </footer>
      </div>
    </article>
  )
}

function NewStoreDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const create = useCreateStore()
  return (
    <Modal
      title="Nouveau magasin"
      confirm="Créer le magasin"
      ready={name.trim() !== ''}
      pending={create.isPending}
      error={create.error}
      onClose={onClose}
      onSubmit={() =>
        create.mutate(
          { name: name.trim(), address: address.trim() },
          {
            onSuccess: () => {
              toast(`${name.trim()} est créé`)
              onClose()
            },
          },
        )
      }
    >
      <p className="mt-2 text-muted">Il vend les mêmes articles, avec un stock à zéro, et accepte les mêmes paiements que le magasin ouvert.</p>
      <div className="mt-5 grid gap-5">
        <Field label="Nom du magasin">
          <input maxLength={40} value={name} onChange={(e) => setName(e.target.value)} className={fieldClass} />
        </Field>
        <Field label="Adresse">
          <input maxLength={80} value={address} onChange={(e) => setAddress(e.target.value)} className={fieldClass} />
        </Field>
      </div>
    </Modal>
  )
}
