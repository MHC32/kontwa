import type { ComponentProps } from 'react'

const VARIANTS = {
  main: 'bg-accent text-on-accent enabled:hover:bg-accent-hover [a&]:hover:bg-accent-hover',
  line: 'border-border! bg-surface hover:border-strong!',
  danger: 'bg-danger-strong text-white enabled:hover:brightness-90',
  'danger-line': 'border-border! bg-surface text-danger hover:border-danger!',
}
export type Variant = keyof typeof VARIANTS

/** Also for a link that looks like a button: <Link className={buttonClass('main')}>. One `main` per screen. */
export const buttonClass = (variant: Variant) =>
  `inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border-2 border-transparent px-[.9rem] py-[.6rem] md:px-[1.2rem] md:py-[.75rem] font-bold transition-colors disabled:opacity-50 ${VARIANTS[variant]}`

type ButtonProps = ComponentProps<'button'> & { variant?: Variant; pending?: boolean }

/** While `pending`, the button says so and cannot be pressed twice. */
export function Button({ variant = 'line', pending = false, disabled, className = '', children, ...props }: ButtonProps) {
  return (
    <button type="button" {...props} disabled={disabled || pending} className={`${buttonClass(variant)} ${className}`}>
      {pending ? 'Envoi…' : children}
    </button>
  )
}

/** An action or a link inside text. */
export const linkClass = 'font-semibold text-link underline underline-offset-3 hover:decoration-2'
