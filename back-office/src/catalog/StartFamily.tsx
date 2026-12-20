import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { Field, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { type Item, useStartFamily } from './catalog'

/** The item on screen becomes the first version: it keeps its stock, its barcode and its past sales. */
export function StartFamily({ item, onClose }: { item: Item; onClose: () => void }) {
  const [option, setOption] = useState('Taille')
  const [value, setValue] = useState('')
  const start = useStartFamily(item.id)
  const navigate = useNavigate()
  const { search } = useLocation()
  return (
    <Modal
      title="Ajouter des variantes"
      confirm="Continuer"
      ready={!!option.trim() && !!value.trim()}
      pending={start.isPending}
      error={start.error}
      onClose={onClose}
      onSubmit={() =>
        start.mutate(
          { options: [option.trim()], optionValues: [value.trim()] },
          { onSuccess: ({ id }) => navigate({ pathname: `/articles/famille-${id}`, search }, { replace: true }) },
        )
      }
    >
      <p className="mt-3 text-muted">{item.name} devient la première variante. Son stock et ses ventes ne changent pas.</p>
      <div className="mt-5 grid grid-cols-2 gap-5">
        <Field label="Ce qui change">
          <input required maxLength={30} value={option} onChange={(e) => setOption(e.target.value)} className={fieldClass} />
        </Field>
        <Field label="Pour celui-ci">
          <input required maxLength={30} placeholder="M" value={value} onChange={(e) => setValue(e.target.value)} className={fieldClass} />
        </Field>
      </div>
    </Modal>
  )
}
