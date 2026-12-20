import { useState } from 'react'
import { api, download } from '../lib/api'
import { plural } from '../lib/format'
import { toast } from '../lib/toast'
import { Button } from '../ui/Button'
import { Field, fieldClass } from '../ui/fields'
import { Alert, Loading } from '../ui/messages'
import { Sheet } from '../ui/Sheet'
import { useCatalogChange } from './catalog'

type Result = { created: number; updated: number; errors: Array<{ line: number; message: string }>; saved: boolean }
const MAX_BYTES = 2_000_000 // like the API

/** Older spreadsheets do not save in UTF-8: their accents would come out wrong. */
async function readText(file: File): Promise<string> {
  const bytes = await file.arrayBuffer()
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

/** The catalog taken out to a spreadsheet, and put back. Nothing is written before the owner has seen what will change. */
export function FilesSheet({ onClose }: { onClose: () => void }) {
  const [csv, setCsv] = useState('')
  const [error, setError] = useState('')
  const send = useCatalogChange((body: { csv: string; dryRun: boolean }) => api<Result>('/store/products/import', { method: 'POST', body }))
  const result = send.data
  const bad = result?.errors ?? []

  const choose = async (file: File | undefined) => {
    send.reset()
    setError('')
    setCsv('')
    if (!file) return
    if (file.size > MAX_BYTES) return setError('Ce fichier est trop gros : 2 Mo au plus.')
    const text = await readText(file)
    setCsv(text)
    send.mutate({ csv: text, dryRun: true })
  }
  return (
    <Sheet title="Importer, exporter" onClose={onClose}>
      <div className="flex flex-col gap-6 px-7 py-6">
        <section className="grid gap-3">
          <h3 className="font-bold font-display text-xl">Exporter</h3>
          <p className="text-muted">Tous vos articles en vente dans un fichier pour Excel ou LibreOffice, avec le stock de ce magasin.</p>
          <Button onClick={() => download('/store/products/export').catch((e: Error) => setError(e.message))} className="w-fit">
            Télécharger les articles
          </Button>
        </section>
        <hr className="border-border" />
        <section className="grid gap-3">
          <h3 className="font-bold font-display text-xl">Importer</h3>
          <p className="text-muted">
            Partez du fichier exporté : changez un prix, ajoutez des lignes, puis enregistrez-le en CSV. Une ligne avec un code met l’article à jour,
            une ligne sans code en crée un. Le stock des articles déjà là ne bouge pas.
          </p>
          <Field label="Fichier CSV">
            <input type="file" accept=".csv,text/csv" onChange={(e) => choose(e.target.files?.[0])} className={fieldClass} />
          </Field>
          {send.isPending && <Loading>Lecture du fichier…</Loading>}
          {(error || send.error) && <Alert>{error || send.error?.message}</Alert>}
          {result && bad.length === 0 && !result.saved && (
            <div className="rounded-[10px] bg-bg p-4">
              <p className="font-semibold">
                {plural(result.created, 'article')} à créer, {plural(result.updated, 'article')} à mettre à jour.
              </p>
              <Button
                variant="main"
                pending={send.isPending}
                className="mt-3"
                onClick={() =>
                  send.mutate(
                    { csv, dryRun: false },
                    {
                      onSuccess: (done) => {
                        if (!done.saved) return
                        toast('Articles importés')
                        onClose()
                      },
                    },
                  )
                }
              >
                Importer
              </Button>
            </div>
          )}
          {bad.length > 0 && (
            <div role="alert" className="rounded-[10px] bg-danger-soft p-4 text-danger">
              <p className="font-semibold">Rien n’a été importé : {plural(bad.length, 'ligne')} à corriger.</p>
              <ul className="mt-2 grid gap-1.5">
                {bad.slice(0, 20).map((e) => (
                  <li key={e.line}>
                    <strong>Ligne {e.line}.</strong> {e.message}
                  </li>
                ))}
              </ul>
              {bad.length > 20 && <p className="mt-2">Et {bad.length - 20} autres.</p>}
            </div>
          )}
        </section>
      </div>
    </Sheet>
  )
}
