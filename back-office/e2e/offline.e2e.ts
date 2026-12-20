import { expect, test } from '@playwright/test'
import { check } from './check.ts'

// The network goes away in a real browser: the till must open, sell, and lose nothing.
test('a till sells without a connection, then sends its sales', async ({ page, context, isMobile }, { project }) => {
  test.setTimeout(120_000)
  const openBasket = async () => {
    if (isMobile) await page.getByRole('button', { name: /article.*HTG/ }).click()
  }
  await page.goto('/caisse/')
  await page.getByRole('button', { name: 'Essayer la caisse de démonstration' }).click()
  await page
    .getByRole('button', { name: /Boutik Solèy/ })
    .first()
    .click()
  for (const digit of '2222') await page.getByRole('button', { name: digit, exact: true }).click()
  await page.getByRole('button', { name: /^Riz 5 lb/ }).waitFor()
  await expect.poll(() => page.evaluate(`caches.match('/api/products?limit=5000').then(Boolean)`)).toBe(true)

  await context.setOffline(true)
  await page.reload() // the phone was put to sleep, and the page opened again
  await page.getByLabel('Chercher un article').fill('savon')
  await expect(page.getByRole('button', { name: /^Riz 5 lb/ })).toBeHidden({ timeout: 20_000 })
  await page.getByRole('button', { name: /^Savon/ }).click()
  await openBasket()
  await page.getByRole('button', { name: 'Encaisser' }).click()
  await page.getByRole('button', { name: 'Espèces' }).click()
  await page.getByRole('button', { name: /^100,00/ }).click()
  const receipt = page.getByRole('dialog', { name: /Vente enregistrée|À rendre/ })
  await expect(receipt).toContainText('La vente est gardée sur cet appareil')
  const code = /HC[0-9A-F]{10}/.exec(await receipt.innerText())?.[0]
  expect(code).toBeTruthy()
  await check(page, 'offline-receipt', project.name)
  await page.getByRole('button', { name: 'Vente suivante' }).click()
  await page.getByRole('button', { name: /1 vente sur cet appareil/ }).click()
  await check(page, 'offline-list', project.name)
  await page.getByRole('button', { name: 'Fermer', exact: true }).click()

  await context.setOffline(false)
  await expect(page.getByRole('button', { name: /vente sur cet appareil/ })).toBeHidden({ timeout: 40_000 })
  // The receipt in the customer's hand has the code the shop finds.
  await page
    .getByRole('button', { name: /tickets/i })
    .first()
    .click()
  await expect(page.getByRole('button', { name: new RegExp(code!) })).toBeVisible()
})
