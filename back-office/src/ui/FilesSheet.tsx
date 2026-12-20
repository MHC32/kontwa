import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api, download } from '../lib/api'
import { plural } from '../lib/format'
import { toast } from '../lib/toast'
import { Button } from '../ui/Button'
import { Field, fieldClass } from '../ui/fields'
import { Alert, Loading } from '../ui/messages'
import { Sheet } from '../ui/Sheet'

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

type FilesSheetProps = {
  noun: string // "article", "client"
  exportPath: string
  importPath: string
  exportHelp: string
  importHelp: string
  refresh: string[] // what the screens read again after an import
  onClose: () => void
}

/** A list taken out to a spreadsheet, and put back. Nothing is written before the owner has seen what will change. */
export function FilesSheet({ noun, exportPath, importPath, exportHelp, importHelp, refresh, onClose }: FilesSheetProps) {
  const queryClient = useQueryClient()
  const [csv, setCsv] = useState('')
  const [error, setError] = useState('')
  const send = useMutation({
    mutationFn: (body: { csv: string; dryRun: boolean }) => api<Result>(importPath, { method: 'POST', body }),
    onSettled: () => Promise.all(refresh.map((key) => queryClient.invalidateQueries({ queryKey: [key] }))),
  })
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
          <p className="text-muted">{exportHelp}</p>
          <Button onClick={() => download(exportPath).catch((e: Error) => setError(e.message))} className="w-fit">
            Télécharger les {noun}s
          </Button>
        </section>
        <hr className="border-border" />
        <section className="grid gap-3">
          <h3 className="font-bold font-display text-xl">Importer</h3>
          <p className="text-muted">{importHelp}</p>
          <Field label="Fichier CSV">
            <input type="file" accept=".csv,text/csv" onChange={(e) => choose(e.target.files?.[0])} className={fieldClass} />
          </Field>
          {send.isPending && <Loading>Lecture du fichier…</Loading>}
          {(error || send.error) && <Alert>{error || send.error?.message}</Alert>}
          {result && bad.length === 0 && !result.saved && (
            <div className="rounded-[10px] bg-bg p-4">
              <p className="font-semibold">
                {plural(result.created, noun)} à créer, {plural(result.updated, noun)} à mettre à jour.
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
                        toast('Import terminé')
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
