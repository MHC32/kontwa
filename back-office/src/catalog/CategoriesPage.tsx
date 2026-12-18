import { ArrowLeft, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { type Category, useCategories, useDeleteCategory, useSaveCategory } from './catalog'

type Open = { action: 'create' } | { action: 'edit' | 'delete'; category: Category }

export function CategoriesPage() {
  const categories = useCategories()
  const [open, setOpen] = useState<Open | null>(null)
  const close = () => setOpen(null)

  return (
    <section>
      <Link to="/articles" className="flex items-center gap-2 text-muted text-sm hover:text-text">
        <ArrowLeft className="size-4" aria-hidden="true" />
        Articles
      </Link>
      <header className="mt-4 flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-semibold text-3xl">Catégories</h1>
        <button
          type="button"
          onClick={() => setOpen({ action: 'create' })}
          className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 font-medium text-sm text-white hover:bg-primary-hover"
        >
          <Plus className="size-5" aria-hidden="true" />
          Nouvelle catégorie
        </button>
      </header>

      {categories.isPending && (
        <p role="status" className="mt-8 text-muted">
          Chargement des catégories…
        </p>
      )}
      {categories.isError && (
        <p role="alert" className="mt-8 rounded-xl bg-danger-soft p-4 text-danger">
          {categories.error.message}
        </p>
      )}
      <ul className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
        {categories.data?.categories.map((category) => (
          <li key={category.id} className="overflow-hidden rounded-2xl border border-border">
            <div className="h-2 bg-border" style={{ backgroundColor: category.color ?? undefined }} />
            <div className="p-5">
              <Link to={`/articles?categoryId=${category.id}`} className="font-semibold text-lg hover:text-primary">
                {category.name}
              </Link>
              <div className="mt-4 flex gap-5 text-sm">
                <button
                  type="button"
                  onClick={() => setOpen({ action: 'edit', category })}
                  aria-label={`Modifier ${category.name}`}
                  className="font-medium text-primary hover:underline"
                >
                  Modifier
                </button>
                <button
                  type="button"
                  onClick={() => setOpen({ action: 'delete', category })}
                  aria-label={`Supprimer ${category.name}`}
                  className="font-medium text-danger hover:underline"
                >
                  Supprimer
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>

      {open?.action === 'create' && <CategoryDialog onClose={close} />}
      {open?.action === 'edit' && <CategoryDialog category={open.category} onClose={close} />}
      {open?.action === 'delete' && <DeleteDialog category={open.category} onClose={close} />}
    </section>
  )
}

function CategoryDialog({ category, onClose }: { category?: Category; onClose: () => void }) {
  const [name, setName] = useState(category?.name ?? '')
  const [color, setColor] = useState(category?.color ?? '#2563eb')
  const save = useSaveCategory(category?.id)
  return (
    <Modal
      title={category ? 'Modifier la catégorie' : 'Nouvelle catégorie'}
      confirm="Enregistrer"
      ready={name.trim() !== ''}
      pending={save.isPending}
      error={save.error}
      onSubmit={() => save.mutate({ name: name.trim(), color }, { onSuccess: onClose })}
      onClose={onClose}
    >
      <div className="mt-5 grid grid-cols-[1fr_auto] gap-4">
        <label className="block font-medium text-sm">
          Nom
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} className={`${fieldClass} mt-2 font-normal`} />
        </label>
        <label className="block font-medium text-sm">
          Couleur
          <input
            type="color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
            className="mt-2 block h-10 w-16 cursor-pointer rounded-lg border border-border bg-surface p-1"
          />
        </label>
      </div>
    </Modal>
  )
}

function DeleteDialog({ category, onClose }: { category: Category; onClose: () => void }) {
  const remove = useDeleteCategory(category.id)
  return (
    <Modal
      title={`Supprimer « ${category.name} » ?`}
      confirm="Supprimer"
      danger
      ready
      pending={remove.isPending}
      error={remove.error}
      onSubmit={() => remove.mutate(undefined, { onSuccess: onClose })}
      onClose={onClose}
    >
      <p className="mt-2 text-muted text-sm">Ses articles restent en vente, sans catégorie.</p>
    </Modal>
  )
}
