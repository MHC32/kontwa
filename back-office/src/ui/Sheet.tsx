import { X } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef } from 'react'

type SheetProps = { title: string; top?: ReactNode; wall?: boolean; onClose: () => void; children: ReactNode }

/** A page that slides over the list, which stays in place behind it. The browser's own <dialog>, like Modal. */
export function Sheet({ title, top, wall, onClose, children }: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => ref.current?.showModal(), [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // A sheet opened over another one: React passes its `close` on to the sheet below, which must stay open.
      onClose={(event) => event.target === event.currentTarget && onClose()}
      className={`mr-0 ml-auto h-dvh max-h-none w-[min(520px,100%)] max-w-none animate-side text-text backdrop:bg-[#1a1c33a6] ${wall ? 'bg-wall' : 'bg-surface'}`}
    >
      <div className="flex min-h-full flex-col">
        <header className="relative bg-wall px-7 pt-6 pb-5 text-on-wall">
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="absolute top-4 right-4 grid size-11 place-items-center rounded-[10px] hover:bg-wall-deep"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
          <h2 id={titleId} className="pr-12 text-2xl">
            {title}
          </h2>
          {top}
        </header>
        {children}
      </div>
    </dialog>
  )
}

/** The form of a sheet: the fields scroll, the buttons stay at hand. */
export function SheetForm({ onSubmit, footer, children }: { onSubmit: () => void; footer: ReactNode; children: ReactNode }) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
      className="flex flex-1 flex-col"
    >
      <div className="flex flex-1 flex-col gap-[1.15rem] px-7 py-6">{children}</div>
      {footer && <footer className="sticky bottom-0 flex gap-3 border-border border-t bg-surface px-7 py-4">{footer}</footer>}
    </form>
  )
}
