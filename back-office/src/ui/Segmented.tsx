import { useId } from 'react'

type SegmentedProps<T extends string> = {
  legend: string
  options: ReadonlyArray<{ id: T; label: string }>
  value: T
  onChange: (value: T) => void
}

/** A few choices side by side. Radio buttons underneath, so the arrow keys work. */
export function Segmented<T extends string>({ legend, options, value, onChange }: SegmentedProps<T>) {
  const name = useId()
  return (
    <fieldset className="flex w-fit rounded-[10px] border border-border bg-surface p-1">
      <legend className="sr-only">{legend}</legend>
      {options.map((option) => (
        <label
          key={option.id}
          className={`cursor-pointer rounded-[7px] px-3.5 py-1.5 font-semibold text-[15px] transition-colors has-focus-visible:outline-3 has-focus-visible:outline-strong has-focus-visible:outline-offset-2 ${
            value === option.id ? 'bg-strong text-on-strong' : 'text-muted hover:text-text'
          }`}
        >
          <input type="radio" name={name} value={option.id} checked={value === option.id} onChange={() => onChange(option.id)} className="sr-only" />
          {option.label}
        </label>
      ))}
    </fieldset>
  )
}
