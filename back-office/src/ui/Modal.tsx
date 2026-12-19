import { type ReactNode, useEffect, useId, useRef } from 'react'
import { Button } from './Button'
import { Alert } from './messages'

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
      className="m-auto w-[min(32rem,calc(100%-2rem))] rounded-[14px] border border-border bg-surface p-7 text-left text-text backdrop:bg-black/50"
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
        {error && <Alert className="mt-4">{error.message}</Alert>}
        <div className="mt-6 flex justify-end gap-3">
          <Button onClick={onClose} disabled={pending} variant="line">
            Retour
          </Button>
          <Button type="submit" pending={pending} disabled={!ready} variant={danger ? 'danger' : 'main'}>
            {confirm}
          </Button>
        </div>
      </form>
    </dialog>
  )
}
