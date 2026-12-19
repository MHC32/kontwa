import { useState } from 'react'
import { toast } from '../lib/toast'
import { Field, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { type Category, useDeleteCategory, useSaveCategory } from './catalog'

/** Without a category, creates one. */
export function CategoryDialog({ category, onClose }: { category?: Category | undefined; onClose: () => void }) {
  const [deleting, setDeleting] = useState(false)
  const [name, setName] = useState(category?.name ?? '')
  const [color, setColor] = useState(category?.color ?? '#b4c0f0')
  const save = useSaveCategory(category?.id)
  if (category && deleting) return <DeleteDialog category={category} onClose={onClose} />
  return (
    <Modal
      title={category ? 'Renommer la catégorie' : 'Nouvelle catégorie'}
      confirm="Enregistrer"
      ready={name.trim() !== ''}
      pending={save.isPending}
      error={save.error}
      onSubmit={() =>
        save.mutate(
          { name: name.trim(), color },
          {
            onSuccess: () => {
              toast(category ? 'Catégorie enregistrée' : 'Catégorie créée')
              onClose()
            },
          },
        )
      }
      onClose={onClose}
    >
      <div className="mt-5 grid grid-cols-[1fr_auto] gap-4">
        <Field label="Nom">
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} className={fieldClass} />
        </Field>
        <Field label="Couleur">
          <input
            type="color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
            className="block h-[50px] w-16 cursor-pointer rounded-[10px] border-2 border-border bg-surface p-1"
          />
        </Field>
      </div>
      <p className="mt-2 text-muted text-sm">La couleur sert aux boutons de la caisse.</p>
      {category && (
        <button type="button" onClick={() => setDeleting(true)} className="mt-4 font-semibold text-danger underline underline-offset-3">
          Supprimer cette catégorie
        </button>
      )}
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
      onSubmit={() =>
        remove.mutate(undefined, {
          onSuccess: () => {
            toast('Catégorie supprimée')
            onClose()
          },
        })
      }
      onClose={onClose}
    >
      <p className="mt-2 text-muted">Ses articles restent en vente, sans catégorie.</p>
    </Modal>
  )
}
