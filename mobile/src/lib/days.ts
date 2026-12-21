// The shop's day, not the phone's: a customer travelling still sees the day of the purchase.
const day = new Intl.DateTimeFormat('fr', { timeZone: 'America/Port-au-Prince', weekday: 'long', day: 'numeric', month: 'long' })

/** Purchases under "Aujourd'hui", "Hier", then their date. They come sorted, the newest first. */
export function byDay<T extends { createdAt: string }>(items: T[], now = Date.now()): Array<{ title: string; data: T[] }> {
  const today = day.format(now)
  const yesterday = day.format(now - 24 * 3600 * 1000)
  const days: Array<{ title: string; data: T[] }> = []
  for (const item of items) {
    const said = day.format(new Date(item.createdAt))
    const title = said === today ? 'Aujourd’hui' : said === yesterday ? 'Hier' : said.charAt(0).toUpperCase() + said.slice(1)
    const last = days.at(-1)
    if (last?.title === title) last.data.push(item)
    else days.push({ title, data: [item] })
  }
  return days
}
