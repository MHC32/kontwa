import { Printer } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from './Button'

/** Prints `children` alone, on the paper that `page` describes (the value of CSS @page). */
export function PrintButton({ page, children }: { page: string; children: ReactNode }) {
  const [printing, setPrinting] = useState(false)
  // The paper has to be in the page before the print window opens; it leaves as soon as that window closes.
  useEffect(() => {
    if (!printing) return
    window.print()
    setPrinting(false)
  }, [printing])
  return (
    <>
      <Button onClick={() => setPrinting(true)}>
        <Printer className="size-5" aria-hidden="true" />
        Imprimer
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
