import { expect, type Page, test } from '@playwright/test'
import { check } from './check.ts'
import { enterDemo } from './demo.ts'

const MANAGER_PIN = '1111'

async function enterTill(page: Page) {
  await page.goto('/caisse/')
  await page.getByRole('button', { name: 'Essayer la caisse de démonstration' }).click()
  await page
    .getByRole('button', { name: /Boutik Solèy/ })
    .first()
    .click()
  for (const digit of '2222') await page.getByRole('button', { name: digit, exact: true }).click()
  await page.getByRole('button', { name: /^Savon/ }).waitFor()
}

test('a seller gives back money and a special discount only with a manager beside them', async ({ page, isMobile }, { project }) => {
  test.setTimeout(120_000)
  await enterTill(page)
  await page.getByRole('button', { name: /^Savon/ }).click()
  if (isMobile) await page.getByRole('button', { name: /article.*HTG/ }).click()
  const reserved = page.getByRole('option', { name: /avec un responsable/ }).first()
  await page.getByLabel('Remise').selectOption((await reserved.getAttribute('value')) ?? '')
  await page.getByRole('button', { name: 'Encaisser' }).click()
  await page.getByLabel(/PIN d’un responsable/).fill(MANAGER_PIN)
  await check(page, 'approve a discount', project.name)
  await page.getByRole('button', { name: 'Autoriser la remise' }).click()
  await page.getByRole('button', { name: 'Espèces' }).click()
  await page.getByLabel(/Autre montant/).fill('1000')
  await page.getByRole('button', { name: 'Valider la vente' }).click()
  await page.getByRole('button', { name: 'Vente suivante' }).click()

  await page.getByRole('button', { name: 'Tickets', exact: true }).click()
  const tickets = page.getByRole('dialog', { name: 'Mes tickets' })
  await tickets.getByRole('listitem').first().waitFor()
  await check(page, 'my tickets', project.name)
  await tickets.getByRole('listitem').first().getByRole('button').click()
  await expect(page.getByText(/^Remise autorisée par/)).toBeVisible()
  await page.getByRole('button', { name: 'Rembourser' }).click()
  const refund = page.getByRole('dialog', { name: /Rembours/ })
  await refund.getByRole('button', { name: 'Tout rembourser' }).click()
  await refund.getByLabel(/PIN d’un responsable/).fill(MANAGER_PIN)
  await check(page, 'refund at the till', project.name)
  await refund.getByRole('button', { name: /^Rembourser/ }).click()
  await expect(page.getByText(/^Remboursement autorisé par/)).toBeVisible()
  await check(page, 'refund receipt at the till', project.name)
})

test('hours are clocked at the till, read and corrected in the back-office', async ({ page, context }, { project }) => {
  test.setTimeout(120_000)
  const till = await context.newPage()
  await enterTill(till)
  await till.getByRole('button', { name: 'Ma caisse' }).click()
  await till.getByRole('button', { name: 'Pointer mon arrivée' }).click()
  await till.getByRole('button', { name: 'Pointer mon départ' }).waitFor()
  await check(till, 'clock in', project.name)

  await enterDemo(page)
  await page.goto('/employes/heures')
  await expect(page.getByText(/Au travail maintenant : .*Vendeur Démo/)).toBeVisible()
  await page.getByRole('button', { name: 'Ajouter des heures' }).click()
  await page.getByRole('dialog').getByLabel('Employé').selectOption({ label: 'Vendeur Démo' })
  // Each project has its own day: the two share a shop, and hours may not overlap.
  const day = new Date(Date.now() - (project.name === 'phone' ? 3 : 2) * 86_400_000).toISOString().slice(0, 10)
  await page.getByLabel('Arrivée').fill(`${day}T08:00`)
  await page.getByLabel(/^Départ/).fill(`${day}T16:30`)
  await page.getByLabel(/Pourquoi/).fill('Téléphone déchargé')
  await expect(page.getByText('8 h 30 de travail.')).toBeVisible()
  await check(page, 'add hours', project.name)
  await page.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click()
  await page.getByText('Corrigé à la main').first().click()
  await expect(page.getByText(/Motif : Téléphone déchargé/).first()).toBeVisible()
  await check(page, 'hours', project.name)

  await till.getByRole('button', { name: 'Pointer mon départ' }).click()
  await till.getByRole('button', { name: 'Pointer mon arrivée' }).waitFor()

  await page.goto('/reglages')
  await page.getByRole('heading', { name: 'Droits de l’équipe' }).scrollIntoViewIfNeeded()
  await check(page, 'team rights', project.name)
})
