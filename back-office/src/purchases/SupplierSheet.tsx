import { useState } from 'react'
import { toast } from '../lib/toast'
import { Button } from '../ui/Button'
import { Field, fieldClass } from '../ui/fields'
import { Alert } from '../ui/messages'
import { Sheet, SheetForm } from '../ui/Sheet'
import { type Supplier, useArchiveSupplier, useSaveSupplier } from './purchases'

/** Without a supplier, creates one. */
export function SupplierSheet({ supplier, onClose }: { supplier: Supplier | undefined; onClose: () => void }) {
  const [form, setForm] = useState({ name: supplier?.name ?? '', phone: supplier?.phone ?? '', note: supplier?.note ?? '' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = useSaveSupplier(supplier?.id)
  const archive = useArchiveSupplier(supplier?.id ?? 0)
  const done = (message: string) => {
    toast(message)
    onClose()
  }
  const error = save.error ?? archive.error
  return (
    <Sheet title={supplier ? 'Modifier le fournisseur' : 'Nouveau fournisseur'} onClose={onClose}>
      <SheetForm
        onSubmit={() =>
          !save.isPending &&
          save.mutate({ ...form, name: form.name.trim() }, { onSuccess: () => done(supplier ? 'Fournisseur enregistré' : 'Fournisseur ajouté') })
        }
        footer={
          <>
            <Button type="submit" variant="main" pending={save.isPending} className="flex-1">
              {supplier ? 'Enregistrer' : 'Ajouter'}
            </Button>
            {supplier && (
              <Button
                disabled={archive.isPending}
                onClick={() =>
                  archive.mutate(!supplier.archived, { onSuccess: () => done(supplier.archived ? 'Fournisseur réactivé' : 'Fournisseur archivé') })
                }
              >
                {supplier.archived ? 'Réactiver' : 'Archiver'}
              </Button>
            )}
          </>
        }
      >
        {error && <Alert>{error.message}</Alert>}
        <Field label="Nom">
          <input required maxLength={80} value={form.name} onChange={(e) => set({ name: e.target.value })} className={fieldClass} />
        </Field>
        <Field label="Téléphone" hint="Un numéro WhatsApp permet d’envoyer la commande en un geste.">
          <input
            type="tel"
            maxLength={30}
            pattern="\+?[\d\s().\-]{8,25}"
            title="Un numéro, par exemple 3700 0101 ou +1 305 555 0101"
            value={form.phone}
            onChange={(e) => set({ phone: e.target.value })}
            className={fieldClass}
          />
        </Field>
        <Field label="Note (facultatif)">
          <input
            maxLength={200}
            placeholder="Livre le mardi"
            value={form.note}
            onChange={(e) => set({ note: e.target.value })}
            className={fieldClass}
          />
        </Field>
      </SheetForm>
    </Sheet>
  )
}
