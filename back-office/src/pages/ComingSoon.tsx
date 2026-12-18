import { Construction } from 'lucide-react'

/** A screen planned in a later lot: honest about it instead of a dead link. */
export function ComingSoon({ title, lot }: { title: string; lot: string }) {
  return (
    <section>
      <h1 className="font-semibold text-3xl">{title}</h1>
      <div className="mt-8 flex flex-col items-center gap-3 rounded-2xl border border-border border-dashed px-6 py-16 text-center">
        <Construction className="size-8 text-muted" aria-hidden="true" />
        <p className="font-medium">Écran en construction</p>
        <p className="text-muted text-sm">Prévu au {lot} du back-office.</p>
      </div>
    </section>
  )
}
