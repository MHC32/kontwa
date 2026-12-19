/** How much is left, with a mark where the alert starts. The figures are written next to it. */
type StockGaugeProps = { stock: number; lowStockAt: number | null; onTag?: 'calm' | 'low' }

export function StockGauge({ stock, lowStockAt, onTag }: StockGaugeProps) {
  const low = lowStockAt ?? 0
  const full = Math.max(stock, low * 1.5, 1)
  const percent = (value: number) => `${Math.max(0, value / full) * 100}%`
  // On a price tag it is thin, and takes the tag's own ink once the tag itself has turned to the accent.
  const track = onTag === 'low' ? 'h-1.5 bg-on-accent/20' : onTag ? 'h-1.5 bg-border' : 'h-3 bg-border'
  const fill = onTag === 'low' ? 'bg-on-accent' : stock <= low && !onTag ? 'bg-accent' : 'bg-bar'
  return (
    <span aria-hidden="true" className={`relative block rounded-full ${track}`}>
      <span className={`absolute inset-y-0 left-0 rounded-full ${fill}`} style={{ width: percent(stock) }} />
      {low > 0 && (
        <span className={`absolute -inset-y-1 w-[3px] rounded-full ${onTag === 'low' ? 'bg-on-accent' : 'bg-text'}`} style={{ left: percent(low) }} />
      )}
    </span>
  )
}
