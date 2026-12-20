import { AxeBuilder } from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'
import { enterDemo } from './demo.js'

async function check(page: Page, step: string) {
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

test('an owner creates a shirt in several sizes, and a seller picks the right one', async ({ page, isMobile }, { project }) => {
  test.setTimeout(90_000)
  const shirt = `Maillot ${project.name}` // both projects share one database
  await enterDemo(page)
  await page.goto('/articles/nouveau')
  await page.getByRole('link', { name: 'Créer un article avec variantes' }).click()
  await page.getByRole('textbox', { name: 'Nom' }).fill(shirt)
  await page.getByLabel(/Prix de vente/).fill('500')
  await page.getByLabel('Valeurs de l’option 1').fill('S, M')
  await page.getByRole('button', { name: 'Ajouter une option' }).click()
  await page.getByLabel('Valeurs de l’option 2').fill('Rouge, Bleu')
  await page.getByLabel('Prix de M, Rouge').fill('650')
  await page.getByLabel('Stock de M, Rouge').fill('5')
  await check(page, 'new item')
  await page.screenshot({ path: `test-results/variants-new-${project.name}.png` })
  await page.getByRole('button', { name: 'Créer 4 variantes' }).click()
  await expect(page.getByRole('heading', { name: '4 variantes' })).toBeVisible()
  await check(page, 'family')
  await page.screenshot({ path: `test-results/variants-family-${project.name}.png` })
  await page.getByRole('link', { name: 'M, Rouge', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Nom' })).toBeDisabled()
  await check(page, 'version')

  await page.goto('/caisse/') // already signed in to the back-office: the till only asks which shop
  await page
    .getByRole('button', { name: /Boutik Solèy/ })
    .first()
    .click()
  for (const digit of '2222') await page.getByRole('button', { name: digit, exact: true }).click()
  await page.getByRole('button', { name: new RegExp(`^${shirt}.*dès 500,00.*4 choix`) }).click()
  const sizes = page.getByRole('dialog', { name: shirt })
  await sizes.getByRole('button', { name: /^M, Rouge/ }).waitFor()
  await check(page, 'sizes')
  await page.screenshot({ path: `test-results/variants-till-${project.name}.png` })
  await sizes.getByRole('button', { name: /^M, Rouge/ }).click()
  if (isMobile) await page.getByRole('button', { name: /article.*HTG/ }).click()
  await page.getByRole('button', { name: 'Encaisser' }).click()
  await page.getByRole('button', { name: 'Espèces' }).click()
  await page.getByRole('button', { name: /^650,00/ }).click()
  await expect(page.getByRole('dialog', { name: /Vente enregistrée|À rendre/ })).toContainText(`${shirt} (M, Rouge)`)
})
