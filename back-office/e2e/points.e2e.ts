import { expect, test } from '@playwright/test'
import { check } from './check.ts'
import { enterDemo } from './demo.ts'

// Points earned on one sale pay a part of the next one: through the real API, where a mistake gives money away.
test('a customer earns points, then pays a part with them', async ({ page, isMobile }, { project }) => {
  test.setTimeout(120_000) // two apps, one after the other
  const customer = `Fidèle ${project.name}`
  await enterDemo(page)

  await page.goto('/reglages')
  const giving = page.getByRole('checkbox', { name: 'Donner des points aux clients' })
  if (!(await giving.isChecked())) {
    await giving.check()
    await page.getByLabel(/Part de l’achat/).fill('10')
    await page.getByRole('button', { name: 'Enregistrer les points' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Points enregistrés' })).toBeAttached()
  }
  await check(page, 'points-settings', project.name)

  await page.goto('/clients/nouveau')
  await page.getByLabel('Nom').fill(customer)
  await page.getByLabel(/E-mail/).fill('fidele@exemple.ht')
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click()
  await page.getByRole('button', { name: 'Ajouter ou retirer' }).click()
  await page.getByLabel('Nombre de points').fill('100')
  await page.getByLabel(/Pourquoi/).fill('Bienvenue')
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await expect(page.getByText(/soit 100,00/)).toBeVisible()
  await check(page, 'points-customer', project.name)

  await page.goto('/caisse/') // already signed in: only the shop is asked
  await page
    .getByRole('button', { name: /Boutik Solèy/ })
    .first()
    .click()
  for (const digit of '2222') await page.getByRole('button', { name: digit, exact: true }).click()
  await page.getByRole('button', { name: /^Riz 5 lb/ }).click()
  if (isMobile) await page.getByRole('button', { name: /article.*HTG/ }).click()
  await page.getByRole('button', { name: 'Ajouter le client' }).click()
  await page.getByLabel('Chercher un client').fill(customer)
  await page.getByRole('button', { name: new RegExp(customer) }).click()
  await page.getByRole('button', { name: 'Encaisser' }).click()
  await page.getByRole('button', { name: /^Points/ }).click()
  // Found by name, not by her card: the seller cannot spend her points alone. The owner's PIN answers for it.
  await expect(page.getByText(/passe sa carte/)).toBeVisible()
  await check(page, 'points-proof', project.name)
  await page.getByLabel(/PIN d’un responsable/).fill('1111')
  await page.getByRole('button', { name: 'Autoriser' }).click()
  await check(page, 'points-pay', project.name)
  await page.getByRole('button', { name: 'Utiliser ces points' }).click()
  await expect(page.getByText(/restent à payer sur 750,00/)).toBeVisible()
  await check(page, 'points-left-to-pay', project.name)
  await page.getByRole('button', { name: 'Espèces' }).click()
  await page.getByRole('button', { name: /^650,00/ }).click()
  // 650 HTG in cash at 10 %: 65 points.
  await expect(page.getByRole('dialog', { name: 'Vente enregistrée' })).toContainText(/Points gagnés\s*65/)
  await check(page, 'points-receipt', project.name)
})
