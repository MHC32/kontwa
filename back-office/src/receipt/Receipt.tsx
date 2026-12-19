import type { ReactNode } from 'react'

/** Paper coming out of a till: Kontwa's signature, the same on every screen. `animation` is replayed by changing the key. */
export function ReceiptPrinter({ animation = 'animate-print', children }: { animation?: string; children: ReactNode }) {
  return (
    <div>
      <div aria-hidden="true" className="h-4 rounded-lg bg-slot shadow-[inset_0_3px_5px_#000a]" />
      <div className="-mt-2 overflow-hidden px-4 pb-7">
        <div className={`drop-shadow-[0_7px_6px_#2b306030] ${animation}`}>{children}</div>
      </div>
    </div>
  )
}

export function Receipt({ store, detail, className = '', children }: { store: string; detail: string; className?: string; children: ReactNode }) {
  return (
    <div className={`torn bg-paper px-[1.6em] pt-[2.3em] pb-[2.6em] font-receipt text-paper-ink tabular-nums leading-[1.75] ${className}`}>
      <p className="text-center font-bold">{store}</p>
      <p className="text-center text-[.86em] text-paper-muted">{detail}</p>
      {children}
    </div>
  )
}

export const ReceiptRule = () => <hr className="my-[.75em] border-paper-ink/40 border-t-2 border-dashed" />

export function ReceiptLine({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? 'font-bold' : ''}`}>
      <dt>{label}</dt>
      <dd className="whitespace-nowrap">{value}</dd>
    </div>
  )
}
