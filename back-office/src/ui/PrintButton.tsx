import { Printer } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from './Button'

type PrintButtonProps = { page: string; label?: string; onPrint?: () => void; children: ReactNode }

/** Prints `children` alone, on the paper that `page` describes (the value of CSS @page). */
export function PrintButton({ page, label = 'Imprimer', onPrint, children }: PrintButtonProps) {
  const [printing, setPrinting] = useState(false)
  // The paper has to be in the page before the print window opens; it leaves as soon as that window closes.
  useEffect(() => {
    if (!printing) return
    window.print()
    setPrinting(false)
  }, [printing])
  return (
    <>
      <Button
        onClick={() => {
          setPrinting(true)
          onPrint?.()
        }}
      >
        <Printer className="size-5" aria-hidden="true" />
        {label}
      </Button>
      {printing &&
        createPortal(
          <div className="print-only">
            <style>{`@page { ${page} }`}</style>
            {children}
          </div>,
          document.body,
        )}
    </>
  )
}
