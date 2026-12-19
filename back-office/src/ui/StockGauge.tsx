/** How much is left, with a mark where the alert starts. The figures are written next to it. */
export function StockGauge({ stock, lowStockAt }: { stock: number; lowStockAt: number | null }) {
  const low = lowStockAt ?? 0
  const full = Math.max(stock, low * 1.5, 1)
  const percent = (value: number) => `${Math.max(0, value / full) * 100}%`
  return (
    <span aria-hidden="true" className="relative block h-3 rounded-full bg-border">
      <span className={`absolute inset-y-0 left-0 rounded-full ${stock <= low ? 'bg-accent' : 'bg-bar'}`} style={{ width: percent(stock) }} />
      {low > 0 && <span className="absolute -inset-y-1 w-[3px] rounded-full bg-text" style={{ left: percent(low) }} />}
    </span>
  )
}
