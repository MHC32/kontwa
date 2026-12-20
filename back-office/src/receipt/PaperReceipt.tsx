import { MessageCircle } from 'lucide-react'
import type { ReactNode } from 'react'
import { buttonClass } from '../ui/Button'
import { PrintButton } from '../ui/PrintButton'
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
  return (
    <div className="flex flex-wrap gap-3 *:flex-1">
      {/* 72 mm is what an 80 mm till printer can really print. */}
      <PrintButton page="size: 80mm auto; margin: 0">
        <PaperReceipt store={store} logo={logo} paper={paper} className="w-[72mm] text-[12px] shadow-none [mask:none]" />
      </PrintButton>
      <a href={whatsappUrl(phone, paperText(store, paper))} target="_blank" rel="noreferrer" className={buttonClass('line')}>
        <MessageCircle className="size-5" aria-hidden="true" />
        WhatsApp
      </a>
    </div>
  )
}
