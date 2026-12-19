import { Button } from './Button'

/** Always the first page, the last one and the neighbours; 0 stands for "…". */
export function pageNumbers(page: number, pages: number): number[] {
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
  if (pages <= 7) return range(1, pages)
  const from = Math.max(2, Math.min(page - 1, pages - 4))
  const to = Math.min(pages - 1, Math.max(page + 1, 5))
  return [1, ...(from > 2 ? [0] : []), ...range(from, to), ...(to < pages - 1 ? [0] : []), pages]
}

type PaginationProps = { page: number; size: number; total: number; unit: string; onChange: (page: number) => void }

/** Nothing when everything fits on one page. */
export function Pagination({ page, size, total, unit, onChange }: PaginationProps) {
  const pages = Math.ceil(total / size)
  if (pages < 2) return null
  // aria-disabled, not disabled: the keyboard would lose its place on the last page.
  const step = (to: number, label: string) => (
    <Button aria-disabled={to < 1 || to > pages} onClick={() => to >= 1 && to <= pages && onChange(to)} className="aria-disabled:opacity-50">
      {label}
    </Button>
  )
  return (
    <nav aria-label="Pages" className="mt-7 flex flex-wrap items-center justify-center gap-4 tabular-nums md:justify-between">
      <p className="text-muted">
        {(page - 1) * size + 1} à {Math.min(page * size, total)} sur {total} {unit}
      </p>
      <div className="flex items-center gap-1.5">
        {step(page - 1, 'Précédent')}
        <span className="hidden items-center gap-1.5 md:flex">
          {pageNumbers(page, pages).map((n, i) =>
            n === 0 ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: at most one gap on each side, told apart by its place
              <span key={`gap-${i}`} className="min-w-6 text-center text-muted">
                …
              </span>
            ) : (
              <button
                key={n}
                type="button"
                aria-label={`Page ${n}`}
                aria-current={n === page ? 'page' : undefined}
                onClick={() => onChange(n)}
                className="h-[42px] min-w-[42px] rounded-[10px] px-2 font-semibold hover:bg-wall aria-[current=page]:bg-strong aria-[current=page]:text-on-strong"
              >
                {n}
              </button>
            ),
          )}
        </span>
        <span className="px-2.5 font-semibold md:hidden">
          Page {page} sur {pages}
        </span>
        {step(page + 1, 'Suivant')}
      </div>
    </nav>
  )
}
