import { useState } from 'react'
import { centsToText, parseDecimal } from '../lib/format'
import { toast } from '../lib/toast'
import { Field, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { type Family, useAddVariant } from './catalog'
import { AMOUNT, KILOS, toQuantity, UNITS } from './inputs'

/** A new size of an item already there. Its price starts from the last one's: most of the time it is the same. */
export function AddVariant({ family, onClose }: { family: Family; onClose: () => void }) {
  const last = family.variants.at(-1)
  const [values, setValues] = useState(family.options.map(() => ''))
  const [price, setPrice] = useState(centsToText(last?.priceCents ?? null))
  const [stock, setStock] = useState('')
  const [barcode, setBarcode] = useState('')
  const add = useAddVariant(family.id)
  const priceCents = parseDecimal(price, 2)
  const known = (i: number) => [...new Set(family.variants.map((v) => v.optionValues[i]))]
  return (
    <Modal
      title="Ajouter une variante"
      confirm="Ajouter"
      ready={values.every((v) => v.trim()) && !!priceCents}
      pending={add.isPending}
      error={add.error}
      onClose={onClose}
      onSubmit={() =>
        add.mutate(
          {
            optionValues: values.map((v) => v.trim()),
            priceCents,
            costCents: last?.costCents ?? null,
            sku: null,
            barcode: barcode.trim() || null,
            lowStockAt: null,
            stock: toQuantity(stock) ?? 0,
          },
          {
            onSuccess: () => {
              toast('Variante ajoutée')
              onClose()
            },
          },
        )
      }
    >
      <div className="mt-5 grid grid-cols-2 gap-5">
        {family.options.map((option, i) => (
          <Field key={option} label={option}>
            <input
              required
              maxLength={30}
              list={`values-${i}`}
              value={values[i]}
              onChange={(e) => setValues(values.map((v, at) => (at === i ? e.target.value : v)))}
              className={fieldClass}
            />
            <datalist id={`values-${i}`}>
              {known(i).map((v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
          </Field>
        ))}
        <Field label="Prix de vente (HTG)">
          <input {...AMOUNT} required value={price} onChange={(e) => setPrice(e.target.value)} className={fieldClass} />
        </Field>
        {family.trackStock && (
          <Field label="Stock de départ">
            <input
              {...(family.soldBy === 'weight' ? KILOS : UNITS)}
              placeholder="0"
              value={stock}
              onChange={(e) => setStock(e.target.value)}
              className={fieldClass}
            />
          </Field>
        )}
        <Field label="Code-barres">
          <input maxLength={40} value={barcode} onChange={(e) => setBarcode(e.target.value)} className={fieldClass} />
        </Field>
      </div>
    </Modal>
  )
}
