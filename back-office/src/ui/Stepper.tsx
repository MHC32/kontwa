type StepperProps = { name: string; value: string; max: number; step: number; onChange: (value: string) => void }

const button = 'size-[42px] shrink-0 font-bold text-xl hover:bg-border'

/** − and + around a quantity, which can also be typed. */
export function Stepper({ name, value, max, step, onChange }: StepperProps) {
  const move = (by: number) => onChange(String(Math.min(max, Math.max(0, (Number(value) || 0) + by))))
  return (
    <span className="flex shrink-0 overflow-hidden rounded-[10px] border-2 border-border focus-within:border-strong">
      <button type="button" onClick={() => move(-1)} aria-label={`Moins de ${name}`} className={button}>
        −
      </button>
      <input
        type="number"
        min={0}
        max={max}
        step={step}
        placeholder="0"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label={`Quantité de ${name}`}
        className="w-14 appearance-none bg-transparent text-center font-bold focus:outline-none [&::-webkit-inner-spin-button]:hidden [-moz-appearance:textfield]"
      />
      <button type="button" onClick={() => move(1)} aria-label={`Plus de ${name}`} className={button}>
        +
      </button>
    </span>
  )
}
