import { expect, type Page, test } from '@playwright/test'
import { check } from './check.ts'
import { enterDemo } from './demo.ts'

test('a table orders, the kitchen cooks, and friends pay apart', async ({ page, isMobile }, { project }) => {
  test.setTimeout(180_000)
  const [table, other] = isMobile ? ['Table 2', 'Table 3'] : ['Table 1', 'Table 4']
  const basket = async (p: Page) => isMobile && p.getByRole('button', { name: /article.*HTG/ }).click()
  await page.goto('/caisse/')
  await page.getByRole('button', { name: 'Essayer la caisse de démonstration' }).click()
  await page.getByRole('button', { name: /Solèy Café/ }).click()
  for (const digit of '2222') await page.getByRole('button', { name: digit, exact: true }).click()

  // The waiter seats people, then takes the order.
  await page.getByRole('button', { name: /Salle et commandes/ }).click()
  await page.getByRole('button', { name: `${table} Libre` }).click()
  await page.getByRole('button', { name: /^Griot bananes/ }).click()
  await page.getByRole('button', { name: /^Citronnade/ }).click()
  await page.getByRole('button', { name: /^Citronnade/ }).click()
  await basket(page)
  await page.getByRole('button', { name: 'Précision pour Griot bananes' }).click()
  await page.getByLabel('Précision pour la cuisine').fill('Sans piment')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await check(page, 'resto-basket', project.name)
  await page.getByRole('button', { name: `Envoyer, ${table}` }).click()
  await check(page, 'resto-send', project.name)
  await page.getByRole('dialog', { name: 'Envoyer la commande' }).getByRole('button', { name: 'Envoyer', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Commande envoyée' })).toBeAttached()

  // The kitchen sees the dish and its note, not the drinks of the bar.
  if (isMobile) await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Cuisine' }).click()
  const slip = page.getByRole('article', { name: `${table}, Cuisine` })
  await expect(slip).toContainText('Sans piment')
  await expect(slip).not.toContainText('Citronnade')
  await check(page, 'resto-kitchen', project.name)
  await slip.getByRole('checkbox').click() // not check(): it looks before React has drawn the tick
  await expect(slip.getByRole('checkbox')).toBeChecked()
  await slip.getByRole('button', { name: 'Terminé' }).click()
  await expect(slip).toBeHidden()
  await page.getByRole('button', { name: 'Caisse', exact: true }).click()

  // One pays for a drink alone; the table sees its bill, then pays.
  await page.getByRole('button', { name: /Salle et commandes/ }).click()
  await check(page, 'resto-room', project.name)
  await page.getByRole('button', { name: `Diviser ${table}`, exact: true }).click()
  await page.getByRole('button', { name: 'Plus de Citronnade' }).click()
  await page.getByLabel('Nom du nouveau ticket').fill(`Nadia ${project.name}`)
  await check(page, 'resto-split', project.name)
  await page.getByRole('button', { name: /^Séparer/ }).click()
  await page.getByRole('button', { name: `Addition ${table}`, exact: true }).click()
  const bill = page.getByRole('dialog', { name: `Addition, ${table}` })
  await expect(bill).toContainText('pas encore payée')
  await expect(bill).toContainText('Montant dû')
  await check(page, 'resto-bill', project.name)
  await bill.getByRole('button', { name: 'Fermer' }).click()
  await page.getByRole('button', { name: `Réunir ${table}`, exact: true }).click()
  await page.getByLabel('L’autre ticket').selectOption({ label: await optionOf(page, `Nadia ${project.name}`) })
  await page
    .getByRole('dialog', { name: /Réunir avec/ })
    .getByRole('button', { name: 'Réunir' })
    .click()
  await expect(page.getByRole('button', { name: `Addition Nadia ${project.name}` })).toBeHidden()

  // The order moves to another table, loses a drink with a manager's PIN, and is paid.
  await page
    .getByRole('button', { name: new RegExp(`^${table} .*HTG`) })
    .first()
    .click()
  await page.getByRole('button', { name: 'Moins de Citronnade' }).click()
  await page.getByRole('button', { name: `Envoyer, ${table}` }).click()
  const send = page.getByRole('dialog', { name: 'Envoyer la commande' })
  await send.getByRole('button', { name: `${other} Libre` }).click()
  await send.getByLabel('PIN d’un responsable').fill('1111')
  await check(page, 'resto-move', project.name)
  // A slow network: Escape twice is more than a browser lets a page refuse, and the order must not be lost for the till.
  await page.route('**/open-tickets/**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    await route.continue()
  })
  await send.getByRole('button', { name: 'Envoyer', exact: true }).click()
  await expect(send.getByRole('button', { name: 'Retour' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(send).toBeVisible()
  await expect(send).toBeHidden()
  await page.unroute('**/open-tickets/**')
  await page.getByRole('button', { name: /Salle et commandes/ }).click()
  await page
    .getByRole('button', { name: new RegExp(`^${other} .*HTG`) })
    .first()
    .click()
  await page.getByRole('button', { name: 'Encaisser' }).click()
  await page.getByRole('button', { name: 'Espèces' }).click()
  await page.getByLabel(/Autre montant/).fill('1000')
  await page.getByRole('button', { name: 'Valider la vente' }).click()
  const receipt = page.getByRole('dialog', { name: /À rendre/ })
  await expect(receipt).toContainText(`${other}, Sur place`)
  await expect(receipt).toContainText('Sans piment')
  await check(page, 'resto-receipt', project.name)
})

/** A select takes the whole label, and this one ends with a price. */
const optionOf = async (page: Page, start: string) =>
  (await page.getByLabel('L’autre ticket').getByRole('option').allTextContents()).find((text) => text.startsWith(start)) ?? start

test('an owner opens a restaurant: tables, a station, and back to a shop', async ({ page }, { project }) => {
  test.setTimeout(120_000)
  await enterDemo(page)
  await page.goto('/reglages')
  const on = page.getByRole('switch', { name: 'Ce magasin est un restaurant ou un bar' })
  await on.click()
  await page.getByRole('button', { name: 'Ajouter des tables' }).click()
  await page.getByLabel('Salle').fill(`Terrasse ${project.name}`)
  await page.getByLabel('Combien ?').fill('3')
  await page.getByRole('button', { name: 'Ajouter 3 tables' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Tables ajoutées' })).toBeAttached()
  await page.getByRole('button', { name: 'Ajouter un poste' }).click()
  await page.getByRole('dialog').getByLabel('Nom').fill(`Bar ${project.name}`)
  await page.getByRole('checkbox', { name: /^Boissons(?! du)/ }).check()
  await check(page, 'resto-station', project.name)
  await page.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Poste enregistré' })).toBeAttached()
  await check(page, 'resto-settings', project.name)
  await on.click()
  await expect(page.getByRole('button', { name: 'Ajouter des tables' })).toBeHidden()
})
