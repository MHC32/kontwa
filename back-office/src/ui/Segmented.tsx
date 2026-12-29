import { type ReactNode, useEffect, useId, useRef } from 'react'

type SegmentedProps<T extends string> = {
  legend: string
  options: ReadonlyArray<{ id: T; label: string; count?: number | undefined; icon?: ReactNode }>
  value: T
  onChange: (value: T) => void
}

/** A few choices side by side. Radio buttons underneath, so the arrow keys work. */
export function Segmented<T extends string>({ legend, options, value, onChange }: SegmentedProps<T>) {
  const name = useId()
  const box = useRef<HTMLFieldSetElement>(null)
  // On a phone a long row scrolls sideways: bring the chosen one into sight, without moving the page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the choice is read from the page, and only a new one matters
  useEffect(() => {
    const chosen = box.current?.querySelector<HTMLInputElement>('input:checked')?.parentElement
    if (box.current && chosen) box.current.scrollLeft = chosen.offsetLeft - (box.current.clientWidth - chosen.offsetWidth) / 2
  }, [value])
  return (
    <fieldset ref={box} className="relative flex w-fit min-w-0 max-w-full overflow-x-auto rounded-[10px] border border-border bg-surface p-1">
      <legend className="sr-only">{legend}</legend>
      {options.map((option) => (
        <label
          key={option.id}
          className={`relative cursor-pointer whitespace-nowrap rounded-[7px] px-2.5 py-[.45rem] font-semibold transition-colors has-focus-visible:outline-3 has-focus-visible:outline-strong has-focus-visible:-outline-offset-3 max-md:text-[15px] md:px-[.95rem] ${
            value === option.id ? 'bg-strong text-on-strong' : 'text-muted hover:text-text'
          }`}
        >
          <input type="radio" name={name} value={option.id} checked={value === option.id} onChange={() => onChange(option.id)} className="sr-only" />
          {option.icon}
          {option.label} {option.count !== undefined && <span className="ml-0.5 font-medium">{option.count}</span>}
        </label>
      ))}
    </fieldset>
  )
}
