import { useEffect, useRef } from 'react'
import { useToast } from '../lib/toast'

export function Toaster() {
  const message = useToast()
  const ref = useRef<HTMLParagraphElement>(null)
  // A popover is drawn above an open window, where a plain fixed element would stay dimmed behind it.
  useEffect(() => {
    if (message) ref.current?.showPopover?.()
    else ref.current?.hidePopover?.()
  }, [message])
  return (
    <>
      <p role="status" className="sr-only">
        {message}
      </p>
      <p
        ref={ref}
        popover="manual"
        aria-hidden="true"
        className="inset-auto bottom-24 left-1/2 max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-[10px] border border-white/20 bg-slot px-5 py-3 font-semibold text-white md:bottom-7"
      >
        {message}
      </p>
    </>
  )
}
