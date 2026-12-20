import { AxeBuilder } from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'

const PIN = '2222' // the fictional seller

async function enterTill(page: Page) {
  await page.goto('/caisse/')
  await page.getByRole('button', { name: 'Essayer la caisse de démonstration' }).click()
  await page
    .getByRole('button', { name: /Boutik Solèy/ })
    .first()
    .click()
}
async function typePin(page: Page) {
  for (const digit of PIN) await page.getByRole('button', { name: digit, exact: true }).click()
  await expect(page.getByRole('button', { name: 'Verrouiller la caisse' })).toBeVisible()
}
/** On a phone the basket is behind a button; on a computer it is always there. */
async function openBasket(page: Page, isMobile: boolean) {
  if (isMobile) await page.getByRole('button', { name: /article.*HTG/ }).click()
}

test('a seller installs the till, sells in cash and gives change', async ({ page, isMobile }) => {
  await enterTill(page)
  await typePin(page)
  await page.getByRole('button', { name: /^Riz 5 lb/ }).click()
  await page.getByRole('button', { name: /^Riz en vrac/ }).click()
  await page.getByLabel(/Poids/).fill('0,740')
  await page.getByRole('button', { name: /^Ajouter 88,80/ }).click()
  await openBasket(page, isMobile)
  await page.getByRole('button', { name: 'Encaisser' }).click()
  await page.getByRole('button', { name: 'Espèces' }).click()
  // 838,80 HTG: no such coins, so 840 is asked.
  await expect(page.getByText(/À prendre en espèces : 840,00/)).toBeVisible()
  await page.getByLabel(/Autre montant/).fill('1000')
  await page.getByRole('button', { name: 'Valider la vente' }).click()
  const receipt = page.getByRole('dialog', { name: /À rendre : 160,00/ })
  await expect(receipt).toContainText(/Arrondi\s*\+1,20/)
  await receipt.getByRole('button', { name: 'Vente suivante' }).click()
  // The device stays tied to its shop, and the next person types their own PIN.
  await page.getByRole('button', { name: 'Verrouiller la caisse' }).click()
  await page.reload()
  await expect(page.getByText('Tapez votre PIN')).toBeVisible()
})

test('a customer pays with their phone, and the sale records itself', async ({ page, isMobile }) => {
  await enterTill(page)
  await typePin(page)
  await page.getByRole('button', { name: /^Huile 1 L/ }).click()
  await openBasket(page, isMobile)
  await page.getByRole('button', { name: 'Encaisser' }).click()
  await page.getByRole('button', { name: /MonCash/ }).click()
  await page.getByRole('button', { name: /^Demander 450,00/ }).click()
  await expect(page.getByText('Le client confirme sur son téléphone')).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Vente enregistrée' })).toBeVisible({ timeout: 15_000 })
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`every step of the till meets WCAG AA and fits the width, ${colorScheme}`, async ({ page, isMobile }) => {
    test.setTimeout(120_000)
    await page.emulateMedia({ colorScheme })
    const check = async (step: string) => {
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
      const found = violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
      expect.soft(found, step).toEqual([])
      const [content, width] = await page.evaluate<[number, number]>('[document.documentElement.scrollWidth, innerWidth]')
      expect.soft(content, `${step} scrolls sideways`).toBeLessThanOrEqual(width)
    }
    await page.goto('/caisse/')
    await page.getByRole('button', { name: 'Essayer la caisse de démonstration' }).waitFor()
    await check('sign-in')
    await page.getByRole('button', { name: 'Essayer la caisse de démonstration' }).click()
    await page
      .getByRole('button', { name: /Boutik Solèy/ })
      .first()
      .waitFor()
    await check('shops')
    await page
      .getByRole('button', { name: /Boutik Solèy/ })
      .first()
      .click()
    await check('PIN')
    await typePin(page)
    await page.getByRole('button', { name: /^Savon/ }).click()
    await check('items')
    await page.getByRole('button', { name: 'Ma caisse' }).click()
    await page.getByRole('dialog', { name: 'Ma caisse' }).waitFor()
    await check('drawer')
    await page.getByRole('button', { name: 'Fermer', exact: true }).click()
    await openBasket(page, isMobile)
    await check('basket')
    await page.getByRole('button', { name: 'Ajouter le client' }).click()
    await check('customer')
    await page.getByRole('button', { name: 'Fermer', exact: true }).last().click()
    await page.getByRole('button', { name: 'Encaisser' }).click()
    await page.getByRole('button', { name: 'Espèces' }).waitFor()
    await check('ways to pay')
    await page.getByRole('button', { name: 'Espèces' }).click()
    await check('cash')
    await page.getByRole('button', { name: /^100,00/ }).click()
    await page.getByRole('button', { name: 'Vente suivante' }).waitFor()
    await check('receipt')
  })
}
