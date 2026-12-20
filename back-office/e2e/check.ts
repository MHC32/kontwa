import { AxeBuilder } from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'

/** No accessibility fault, and nothing that makes the page scroll sideways. A picture is kept for a human eye. */
export async function check(page: Page, step: string, project: string) {
  // A colour still on its way from one state to the next has a contrast nobody ever reads.
  await page.evaluate(
    '(async () => { const ends = document.getAnimations().filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime)); await Promise.allSettled(ends.map((a) => a.finished)) })()',
  )
  await page.screenshot({ path: `test-results/${step.replaceAll(' ', '-')}-${project}.png` })
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
  expect
    .soft(
      violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
      step,
    )
    .toEqual([])
  const [content, width] = await page.evaluate<[number, number]>('[document.documentElement.scrollWidth, innerWidth]')
  expect.soft(content, `${step} scrolls sideways`).toBeLessThanOrEqual(width)
}
