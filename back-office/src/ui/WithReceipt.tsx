import type { ReactNode } from 'react'

type WithReceiptProps = {
  header: ReactNode
  label: string
  receipt: ReactNode
  /** Where the receipt goes when there is no room at the side. */
  narrow: 'after-header' | 'last' | 'hidden'
  children: ReactNode
}
const NARROW = { 'after-header': 'mt-6', last: 'order-last mt-8', hidden: 'max-[1099px]:hidden' }

/** A screen with a receipt hanging on its right: the header, the receipt, then the rest, which is also the reading order. */
export function WithReceipt({ header, label, receipt, narrow, children }: WithReceiptProps) {
  return (
    <div className="flex flex-col min-[1100px]:grid min-[1100px]:grid-cols-[minmax(0,1fr)_21rem] min-[1100px]:grid-rows-[auto_1fr] min-[1100px]:gap-x-[clamp(1.5rem,3vw,3rem)]">
      {header}
      {receipt && (
        <aside
          aria-label={label}
          className={`mx-auto w-full max-w-[420px] min-[1100px]:sticky min-[1100px]:top-0 min-[1100px]:order-none min-[1100px]:row-span-2 min-[1100px]:-mt-9 min-[1100px]:self-start ${NARROW[narrow]}`}
        >
          {receipt}
        </aside>
      )}
      <div className="min-w-0">{children}</div>
    </div>
  )
}
