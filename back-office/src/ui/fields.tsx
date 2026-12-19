import { Search } from 'lucide-react'
import type { ReactNode } from 'react'

export const fieldClass =
  'w-full rounded-lg border border-border bg-surface px-3 py-2.5 text-sm outline-none focus:border-primary disabled:opacity-60'

type SearchBoxProps = { value: string; onSearch: (text: string) => void; label: string; placeholder: string }

/** Searches on Enter, not at each key: one request per search, and the Back button stays useful. */
export function SearchBox({ value, onSearch, label, placeholder }: SearchBoxProps) {
  return (
    <search className="w-full sm:w-80">
      <form
        onSubmit={(event) => {
          event.preventDefault()
          onSearch(String(new FormData(event.currentTarget).get('search')).trim())
        }}
        className="relative"
      >
        <Search className="absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted" aria-hidden="true" />
        <input
          key={value}
          type="search"
          name="search"
          defaultValue={value}
          maxLength={40}
          aria-label={label}
          placeholder={placeholder}
          className="w-full rounded-lg border border-border bg-surface py-3 pr-4 pl-12 text-sm outline-none focus:border-primary"
        />
      </form>
    </search>
  )
}

type Pages = { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => unknown }

export function LoadMore({ query }: { query: Pages }) {
  if (!query.hasNextPage) return null
  return (
    <button
      type="button"
      onClick={() => query.fetchNextPage()}
      disabled={query.isFetchingNextPage}
      className="mx-auto mt-6 block rounded-lg border border-border px-5 py-2.5 font-medium text-sm hover:border-primary disabled:opacity-50"
    >
      {query.isFetchingNextPage ? 'Chargement…' : 'Afficher plus'}
    </button>
  )
}

const TONES = {
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  muted: 'bg-surface-muted text-muted',
}

export function Badge({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) {
  return <span className={`inline-block whitespace-nowrap rounded-md px-2.5 py-1 font-medium text-xs ${TONES[tone]}`}>{children}</span>
}

type FilterProps = { label: string; value: string; onChange: (value: string) => void; disabled?: boolean; children: ReactNode }

export function Filter({ label, value, onChange, disabled, children }: FilterProps) {
  return (
    <label className="block text-muted text-sm">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        className="mt-2 block w-full rounded-lg border border-border bg-surface px-3 py-3 text-text outline-none focus:border-primary disabled:opacity-60"
      >
        {children}
      </select>
    </label>
  )
}

export function Card({ title, disabled, children }: { title: string; disabled?: boolean; children: ReactNode }) {
  return (
    <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-5 rounded-2xl border border-border p-6">
      <legend className="sr-only">{title}</legend>
      <p className="font-semibold text-lg" aria-hidden="true">
        {title}
      </p>
      {children}
    </fieldset>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string | undefined; children: ReactNode }) {
  return (
    <div className="text-sm">
      {/* biome-ignore lint/a11y/noLabelWithoutControl: the input is in the children */}
      <label className="block font-medium">
        {label}
        <span className="mt-2 block font-normal">{children}</span>
      </label>
      {hint && <p className="mt-1.5 text-muted text-xs">{hint}</p>}
    </div>
  )
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex items-center gap-3 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-primary" />
      {label}
    </label>
  )
}
