import { Search } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'

export const fieldClass =
  'block w-full rounded-[10px] border-2 border-border bg-surface px-[.9rem] py-[.7rem] focus:border-strong focus:outline-none disabled:opacity-60'

type SearchBoxProps = { value: string; onSearch: (text: string) => void; label: string; placeholder: string }
const PAUSE_MS = 300

/** Searches while typing, after a short pause: one request per word, not one per letter. */
export function SearchBox({ value, onSearch, label, placeholder }: SearchBoxProps) {
  const [text, setText] = useState(value)
  const sent = useRef(value)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const send = (next: string) => {
    clearTimeout(timer.current)
    sent.current = next.trim()
    onSearch(sent.current)
  }
  // Changed from outside, by "Retirer les filtres" or the Back button.
  useEffect(() => {
    if (value === sent.current) return
    sent.current = value
    setText(value)
  }, [value])
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <search className="relative block w-full">
      <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted" aria-hidden="true" />
      <input
        type="search"
        value={text}
        maxLength={40}
        aria-label={label}
        placeholder={placeholder}
        onChange={(event) => {
          const next = event.target.value
          setText(next)
          clearTimeout(timer.current)
          timer.current = setTimeout(() => send(next), PAUSE_MS)
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          event.preventDefault() // it searches, it never sends the form around it
          send(text)
        }}
        className={`${fieldClass} pl-11`}
      />
    </search>
  )
}

const TONES = {
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  muted: 'bg-border text-text',
}

export function Badge({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) {
  return <span className={`inline-block w-fit whitespace-nowrap rounded-md px-2.5 py-0.5 font-bold text-sm ${TONES[tone]}`}>{children}</span>
}

type FilterProps = { label: string; value: string; onChange: (value: string) => void; className?: string; children: ReactNode }

/** Its first option says what it filters ("Tous les vendeurs"), so the label is only for screen readers. */
export function Filter({ label, value, onChange, className = '', children }: FilterProps) {
  return (
    <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} className={`${fieldClass} ${className}`}>
      {children}
    </select>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string | undefined; children: ReactNode }) {
  return (
    <div className="min-w-0">
      {/* biome-ignore lint/a11y/noLabelWithoutControl: the input is in the children */}
      <label className="block font-semibold">
        {label}
        <span className="mt-[.45rem] block font-normal">{children}</span>
      </label>
      {hint && <p className="mt-1.5 text-muted text-sm">{hint}</p>}
    </div>
  )
}

/** `hint`: what the box means, after its label, in small. */
export function Check({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex items-center gap-3">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-5 accent-strong" />
      <span>
        {label}
        {hint && <small className="text-muted text-sm">&nbsp;: {hint}</small>}
      </span>
    </label>
  )
}

/** On or off, at once: for a setting that needs no "Enregistrer". */
export function Switch({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string
  checked: boolean
  disabled?: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <input
      type="checkbox"
      role="switch"
      aria-label={label}
      checked={checked}
      aria-checked={checked}
      disabled={disabled}
      onChange={(event) => onChange(event.target.checked)}
      className="relative block h-[29px] w-[50px] cursor-pointer appearance-none justify-self-end rounded-full bg-muted transition-colors after:absolute after:top-1 after:left-1 after:size-[21px] after:rounded-full after:bg-white after:transition-transform checked:bg-strong checked:after:translate-x-[21px] disabled:opacity-60"
    />
  )
}
