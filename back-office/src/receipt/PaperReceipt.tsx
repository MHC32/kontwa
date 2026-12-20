import { MessageCircle, Printer } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button, buttonClass } from '../ui/Button'
import { type Paper, paperText, whatsappUrl } from './paper'
import { Receipt, ReceiptLine, ReceiptRule } from './Receipt'

type PaperReceiptProps = { store: string; logo: string | null; paper: Paper; className?: string; children?: ReactNode }

/** A ticket as the customer gets it, on the screen and on paper. `children` is a stamp over it. */
export function PaperReceipt({ store, logo, paper, className, children }: PaperReceiptProps) {
  return (
    <Receipt store={store} logo={logo} detail={paper.detail} {...(className && { className })}>
      {paper.header && <p className="mt-[.6em] whitespace-pre-line break-words text-center">{paper.header}</p>}
      <ReceiptRule />
      <dl>
        {paper.about.map((line) => (
          <ReceiptLine key={line.label} {...line} kind="small" />
        ))}
      </dl>
      <ReceiptRule />
      {paper.refundOf && (
        <>
          <p className="text-center font-bold">{paper.refundTitle}</p>
          <p className="text-center text-[.84em] text-paper-muted">{paper.refundOf}</p>
          <ReceiptRule />
        </>
      )}
      {paper.items.map((item) => (
        <div key={item.lineId}>
          <p className="flex justify-between gap-4">
            <span className="min-w-0">{item.label}</span>
            <span>{item.value}</span>
          </p>
          {item.notes.map((text) => (
            <p key={text} className="text-[.84em] text-paper-muted">
              {text}
            </p>
          ))}
        </div>
      ))}
      <ReceiptRule />
      <dl>
        {paper.changes.map((line) => (
          <ReceiptLine key={line.label} {...line} />
        ))}
        <ReceiptLine {...paper.total} kind="due" />
        {paper.after.map((line, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two payments may carry the same name, and the list never changes
          <ReceiptLine key={i} {...line} />
        ))}
      </dl>
      {paper.footer && (
        <>
          <ReceiptRule />
          <p className="whitespace-pre-line break-words text-center">{paper.footer}</p>
        </>
      )}
      {children}
    </Receipt>
  )
}

/** Gives the receipt to the customer: on paper, or on their phone. */
export function GiveReceipt({ store, logo, paper, phone }: PaperReceiptProps & { phone: string | null | undefined }) {
  const [printing, setPrinting] = useState(false)
  // The paper has to be in the page before the print window opens; it leaves as soon as that window closes.
  useEffect(() => {
    if (!printing) return
    window.print()
    setPrinting(false)
  }, [printing])
  return (
    <div className="flex flex-wrap gap-3 *:flex-1">
      <Button onClick={() => setPrinting(true)}>
        <Printer className="size-5" aria-hidden="true" />
        Imprimer
      </Button>
      <a href={whatsappUrl(phone, paperText(store, paper))} target="_blank" rel="noreferrer" className={buttonClass('line')}>
        <MessageCircle className="size-5" aria-hidden="true" />
        WhatsApp
      </a>
      {printing &&
        createPortal(
          <div className="print-only">
            {/* 72 mm is what an 80 mm till printer can really print. */}
            <style>{'@page { size: 80mm auto; margin: 0 }'}</style>
            <PaperReceipt store={store} logo={logo} paper={paper} className="w-[72mm] text-[12px] shadow-none [mask:none]" />
          </div>,
          document.body,
        )}
    </div>
  )
}
