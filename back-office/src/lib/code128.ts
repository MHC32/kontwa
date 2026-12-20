// Code 128: the barcode of shop labels. Each symbol is 3 bars and 3 spaces, given by their widths, 11 modules in all.
const WIDTHS =
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232'.split(
    ' ',
  )
const STOP = '2331112'
const START_B = 104
const START_C = 105
const TO_C = 99
const TO_B = 100

/** The symbols of a text: digits two by two (set C), which keeps a long number narrow, anything else one by one (set B). */
export function symbols(text: string): number[] | null {
  if (!/^[\x20-\x7e]+$/.test(text)) return null
  const values: number[] = []
  let digits = /^\d{4}/.test(text) || /^\d{2}$/.test(text)
  values.push(digits ? START_C : START_B)
  for (let i = 0; i < text.length; ) {
    if (digits && /^\d\d/.test(text.slice(i))) {
      values.push(Number(text.slice(i, i + 2)))
      i += 2
    } else if (digits) {
      values.push(TO_B)
      digits = false
    } else if (/^(\d\d){2,}(?!\d)/.test(text.slice(i))) {
      values.push(TO_C)
      digits = true
    } else values.push(text.charCodeAt(i++) - 32)
  }
  values.push(values.reduce((sum, value, i) => sum + value * Math.max(1, i), 0) % 103)
  return values
}

/** The bars as [start, width], in modules, and the whole width. Null for a text Code 128 cannot write (an accent). */
export function bars(text: string): { width: number; bars: Array<[number, number]> } | null {
  const values = symbols(text)
  if (!values) return null
  let at = 0
  const result: Array<[number, number]> = []
  for (const [i, width] of [...(values.map((v) => WIDTHS[v]).join('') + STOP)].entries()) {
    if (i % 2 === 0) result.push([at, Number(width)])
    at += Number(width)
  }
  return { width: at, bars: result }
}
