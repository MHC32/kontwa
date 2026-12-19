import { expect, test } from '@playwright/test'
import { enterDemo } from './demo.ts'

// The whole life of a card, through the real API and database: the part of Kontwa where a bug costs money.
test('a customer gets a card, tops it up and pays with it', async ({ page }, { project }) => {
  const customer = `Cliente ${project.name}`
  await enterDemo(page)

  await page.goto('/cartes/nouvelle')
  await page.getByLabel('Nom du client').fill(customer)
  await page.getByLabel(/PIN de la carte/).fill('4826')
  await page.getByLabel(/Pourquoi offrir/).fill('Ouverture du magasin') // the demo shop gives cards to its regulars
  await page.getByText('Madras').click()
  await page.getByRole('button', { name: 'Créer la carte' }).click()
  await page.getByRole('button', { name: 'Poser une carte vierge' }).click()

  await page.getByRole('link', { name: new RegExp(customer) }).click()
  await page.getByRole('button', { name: 'Recharger' }).click()
  await page.getByLabel('Montant reçu (HTG)').fill('2000')
  await page.getByRole('button', { name: /^Ajouter/ }).click()
  await expect(page.getByText('+2 000,00')).toBeVisible()
  await page.getByRole('button', { name: 'Fermer' }).click()

  // Two bags of rice, 1 500 HTG: above the limit, so the PIN is asked.
  await page.getByRole('link', { name: 'Encaisser' }).first().click()
  await page.getByLabel('Chercher un article').fill('Riz 5 lb')
  await page.getByRole('button', { name: 'Plus de Riz 5 lb' }).click()
  await page.getByRole('button', { name: 'Plus de Riz 5 lb' }).click()
  await page.getByRole('button', { name: new RegExp(customer) }).click()
  await page.getByLabel(/PIN/).fill('4826')
  await page.getByRole('button', { name: /^Payer/ }).click()
  await expect(page.getByRole('dialog', { name: 'Paiement accepté' })).toContainText(/Reste sur la carte\s*500,00/)
})
