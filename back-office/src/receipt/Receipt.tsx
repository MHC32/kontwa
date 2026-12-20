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

type ReceiptProps = { store: string; logo: string | null; detail: string | string[]; className?: string; children: ReactNode }

/** The logo prints in black on white, as it would on a till's thermal paper. */
export function Receipt({ store, logo, detail, className = 'text-[14.5px]', children }: ReceiptProps) {
  return (
    <div className={`torn relative bg-paper px-[1.5em] pt-[2.3em] pb-[2.5em] font-receipt text-paper-ink tabular-nums leading-[1.75] ${className}`}>
      {logo && <img src={logo} alt="" className="mx-auto mb-[.5em] size-[3.4em] object-contain [filter:grayscale(1)_contrast(1.6)]" />}
      <p className="text-center font-bold">{store}</p>
      {[detail]
        .flat()
        .filter(Boolean)
        .map((line) => (
          <p key={line} className="text-center text-[.84em] text-paper-muted">
            {line}
          </p>
        ))}
      {children}
    </div>
  )
}

export const ReceiptRule = () => <hr className="my-[.75em] border-paper-ink/40 border-t-2 border-dashed" />

const LINE = {
  big: 'font-bold text-[1.5em] leading-[1.35]',
  strong: 'font-bold',
  due: 'font-bold text-[1.3em] leading-normal',
  small: 'text-[.84em] text-paper-muted',
}

export function ReceiptLine({ label, value, kind }: { label: string; value: string; kind?: keyof typeof LINE }) {
  return (
    <div className={`flex justify-between gap-4 ${kind ? LINE[kind] : ''}`}>
      <dt className="min-w-0">{label}</dt>
      <dd className="whitespace-nowrap">{value}</dd>
    </div>
  )
}
