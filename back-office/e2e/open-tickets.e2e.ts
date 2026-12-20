import { expect, test } from '@playwright/test'
import { check } from './check.ts'

test('a basket is put aside with a note and two discounts, then taken back and paid', async ({ page, isMobile }, { project }) => {
  test.setTimeout(120_000)
  const table = `Table ${project.name}`
  await page.goto('/caisse/')
  await page.getByRole('button', { name: 'Essayer la caisse de démonstration' }).click()
  await page
    .getByRole('button', { name: /Boutik Solèy/ })
    .first()
    .click()
  for (const digit of '2222') await page.getByRole('button', { name: digit, exact: true }).click()
  await page.getByRole('button', { name: /^Riz 5 lb/ }).click()
  if (isMobile) await page.getByRole('button', { name: /article.*HTG/ }).click()
  await page.getByRole('button', { name: 'Ajouter un commentaire' }).click()
  await page.getByLabel('Commentaire').fill('Livrer avant midi')
  await page.getByLabel('Remise', { exact: true }).selectOption({ index: 1 })
  await expect(page.getByRole('button', { name: /^Retirer la remise/ })).toHaveCount(1)
  await check(page, 'aside-basket', project.name)
  await page.getByRole('button', { name: 'Mettre en attente' }).click()
  await page.getByLabel('Nom du ticket').fill(table)
  await check(page, 'aside-name', project.name)
  await page.getByRole('dialog', { name: 'Mettre en attente' }).getByRole('button', { name: 'Mettre en attente' }).click()

  await page.getByRole('button', { name: /Tickets en attente/ }).click()
  await check(page, 'aside-list', project.name)
  await page.getByRole('button', { name: new RegExp(`${table}.*article`) }).click()
  await expect(page.getByLabel('Commentaire')).toHaveValue('Livrer avant midi')
  await page.getByRole('button', { name: 'Encaisser' }).click()
  await page.getByRole('button', { name: 'Espèces' }).click()
  await page.getByLabel(/Autre montant/).fill('1000')
  await page.getByRole('button', { name: 'Valider la vente' }).click()
  const receipt = page.getByRole('dialog', { name: /À rendre/ })
  await expect(receipt).toContainText('Livrer avant midi')
  await check(page, 'aside-receipt', project.name)
  await receipt.getByRole('button', { name: 'Vente suivante' }).click()
  await expect(page.getByText(table)).toBeHidden()
})
