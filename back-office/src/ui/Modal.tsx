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
      // A browser lets a page refuse Escape once, not twice: closed while its answer is on the way, the window comes back.
      onClose={() => (pending ? ref.current?.showModal() : onClose())}
      onCancel={(event) => pending && event.preventDefault()}
      className="m-auto w-[min(32rem,calc(100%-2rem))] rounded-[14px] bg-surface p-7 text-left text-text backdrop:bg-[#1a1c33a6]"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (ready && !pending) onSubmit()
        }}
      >
        <h2 id={titleId} className="text-2xl">
          {title}
        </h2>
        {children}
        {error && <Alert className="mt-4">{error.message}</Alert>}
        <div className="mt-6 flex flex-wrap justify-end gap-3">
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
