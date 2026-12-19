import { type ReactNode, useEffect, useId, useRef } from 'react'

type ModalProps = {
  title: string
  confirm: string
  danger?: boolean
  ready: boolean
  pending: boolean
  error: Error | null
  onSubmit: () => void
  onClose: () => void
  children: ReactNode
}

/** The browser's own <dialog>: focus trap, Escape and the dimmed page come for free. */
export function Modal({ title, confirm, danger, ready, pending, error, onSubmit, onClose, children }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => ref.current?.showModal(), [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(event) => pending && event.preventDefault()}
      className="m-auto w-[min(32rem,calc(100%-2rem))] rounded-2xl border border-border bg-surface p-7 text-left text-text backdrop:bg-black/50"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (ready && !pending) onSubmit()
        }}
      >
        <h2 id={titleId} className="font-semibold text-xl">
          {title}
        </h2>
        {children}
        {error && (
          <p role="alert" className="mt-4 rounded-lg bg-danger-soft p-3 text-danger text-sm">
            {error.message}
          </p>
        )}
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" onClick={onClose} disabled={pending} className="rounded-lg border border-border px-5 py-2.5 font-medium text-sm">
            Retour
          </button>
          <button
            type="submit"
            disabled={!ready || pending}
            className={`rounded-lg px-5 py-2.5 font-medium text-sm text-white disabled:opacity-50 ${danger ? 'bg-danger' : 'bg-primary hover:bg-primary-hover'}`}
          >
            {pending ? 'Envoi…' : confirm}
          </button>
        </div>
      </form>
    </dialog>
  )
}
