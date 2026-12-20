/** "S, M,  l, m" → S, M, l: a value typed twice counts once, whatever its case. */
export function splitValues(text: string): string[] {
  const seen = new Set<string>()
  return text
    .split(/[,;]/)
    .map((v) => v.trim())
    .filter((v) => v && !seen.has(v.toLowerCase()) && seen.add(v.toLowerCase()))
}

/** Every size in every colour, in the order they were typed. Nothing as long as an option has no value. */
export const combinations = (options: string[][]): string[][] =>
  options.reduce<string[][]>((done, values) => done.flatMap((d) => values.map((v) => [...d, v])), options.length ? [[]] : [])
