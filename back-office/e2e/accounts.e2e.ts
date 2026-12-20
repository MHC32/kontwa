import { expect, test } from '@playwright/test'
import { check } from './check.ts'
import { enterDemo } from './demo.ts'

test('a new shop opens from nothing, and the forgotten password has a way out', async ({ page }, { project }) => {
  test.setTimeout(120_000)
  await page.goto('/connexion')
  await page.getByRole('link', { name: 'Mot de passe oublié ?' }).click()
  await check(page, 'forgotten password', project.name)
  await page.getByLabel('E-mail ou téléphone').fill('personne@kontwa.test')
  await page.getByRole('button', { name: 'Recevoir le lien' }).click()
  await page.getByRole('heading', { name: 'Regardez vos e-mails' }).waitFor()
  await page.goto('/nouveau-mot-de-passe#vieux-lien')
  await page.getByLabel(/Nouveau mot de passe/).fill('un-mot-de-passe')
  await page.getByRole('button', { name: 'Changer le mot de passe' }).click()
  await expect(page.getByRole('alert')).toContainText('Ce lien a expiré')
  await check(page, 'new password', project.name)

  await page.goto('/connexion')
  await page.getByRole('link', { name: 'Créer ma boutique' }).click()
  await page.getByLabel('Nom de la boutique').fill(`Chez Rose ${project.name}`)
  await page.getByLabel('Votre nom').fill('Rose Essai')
  await page.getByLabel('E-mail').fill(`rose-${project.name}@kontwa.test`)
  await page.getByLabel(/Mot de passe/).fill('un-mot-de-passe')
  await check(page, 'sign-up', project.name)
  await page.getByRole('button', { name: 'Créer ma boutique' }).click()
  await expect(page.getByRole('heading', { name: /Bonjour/ })).toBeVisible()
  await check(page, 'empty shop', project.name)
})

test('a till is installed under a name, then shut out from the settings', async ({ page, context }, { project }) => {
  test.setTimeout(120_000)
  const name = `Comptoir ${project.name}`
  await enterDemo(page)
  const till = await context.newPage()
  await till.goto('/caisse/')
  await till.getByLabel(/Nom de cet appareil/).fill(name)
  await check(till, 'install a till', project.name)
  await till
    .getByRole('button', { name: /Boutik Solèy/ })
    .first()
    .click()
  for (const digit of '2222') await till.getByRole('button', { name: digit, exact: true }).click()
  await till.getByRole('button', { name: /^Savon/ }).waitFor()

  await page.goto('/reglages')
  await page.getByRole('button', { name: `Modifier ${name}` }).click()
  await page.getByLabel('Bloquer cette caisse').check()
  await check(page, 'block a till', project.name)
  await page.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText(`${name}Bloquée`)).toBeVisible()
  await page.getByRole('heading', { name: 'Caisses installées' }).scrollIntoViewIfNeeded()
  await check(page, 'tills', project.name)

  await till.getByRole('button', { name: 'Ma caisse' }).click()
  await expect(till.getByText('Tapez votre PIN')).toBeVisible()
  for (const digit of '2222') await till.getByRole('button', { name: digit, exact: true }).click()
  await expect(till.getByRole('alert')).toContainText('Cette caisse est bloquée')
})
