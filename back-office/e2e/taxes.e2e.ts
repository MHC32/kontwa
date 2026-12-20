import { expect, test } from '@playwright/test'
import { check } from './check.js'
import { enterDemo } from './demo.js'

test('a tax goes from the settings to the receipt the customer keeps', async ({ page, isMobile }, { project }) => {
  test.setTimeout(120_000)
  const [tax, dish] = [`Service ${project.name}`, `Jus ${project.name}`] // both projects share one database
  await enterDemo(page)
  await page.goto('/reglages')
  await page.getByRole('button', { name: 'Ajouter une taxe' }).click()
  await page.getByLabel('Nom', { exact: true }).fill(tax)
  await page.getByLabel('Pour cent').fill('10')
  await page.getByLabel('Le prix affiché').selectOption('on')
  // Only on the item below: the other tests sell the rest of the shop.
  await page.getByLabel('Cocher sur les nouveaux articles').uncheck()
  await page.getByLabel('Cocher sur tous les articles déjà créés').uncheck()
  await check(page, 'tax', project.name)
  await page.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText(`${tax}, 10 %`)).toBeVisible()
  await page.getByLabel('Langue du reçu').selectOption('ht') // a draft: never saved here
  await page.getByLabel('Message en haut').fill('Byenveni lakay nou')
  await check(page, 'receipt settings', project.name)

  await page.goto('/articles/nouveau')
  await page.getByRole('textbox', { name: 'Nom' }).fill(dish)
  await page.getByLabel(/Prix de vente/).fill('200')
  await page.getByLabel(new RegExp(`^${tax}`)).check()
  await page.getByRole('button', { name: 'Créer l’article' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()

  await page.goto('/caisse/')
  await page
    .getByRole('button', { name: /Boutik Solèy/ })
    .first()
    .click()
  for (const digit of '2222') await page.getByRole('button', { name: digit, exact: true }).click()
  await page.getByRole('button', { name: new RegExp(`^${dish}`) }).click()
  if (isMobile) await page.getByRole('button', { name: /article.*HTG/ }).click()
  await expect(page.getByText(`${tax} 10 %`)).toBeVisible()
  await check(page, 'basket with a tax', project.name)
  await page.getByRole('button', { name: 'Encaisser' }).click()
  await page.getByRole('button', { name: 'Espèces' }).click()
  await page.getByRole('button', { name: /^220,00/ }).click()
  const done = page.getByRole('dialog', { name: 'Vente enregistrée' })
  await expect(done).toContainText(/Service.*10 %.*20,00.*Total.*220,00/)
  await expect(done.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', /wa\.me.*220%2C00/)
  await check(page, 'receipt with a tax', project.name)
  // The printed page holds the receipt and nothing else.
  await page.evaluate('window.print = () => { window.printed = document.querySelector(".print-only")?.textContent }')
  await done.getByRole('button', { name: 'Imprimer' }).click()
  expect(await page.evaluate('window.printed')).toContain(dish)
})
