import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { check } from './check.ts'
import { enterDemo } from './demo.ts'

test('reports answer for every shop, some hours, and what is not a sale', async ({ page }, { project }) => {
  test.setTimeout(120_000)
  await enterDemo(page)
  await page.getByLabel('Magasin', { exact: true }).selectOption('all')
  await expect(page.getByRole('complementary', { name: 'Résumé de la période' })).toContainText('Tous mes magasins')
  await page.waitForLoadState('networkidle')
  await check(page, 'home of every shop', project.name)

  await page.goto('/rapports')
  await page.getByLabel('Moment de la journée').selectOption('custom')
  await page.getByRole('table').waitFor()
  await check(page, 'report by hours', project.name)
  await page.getByText('Remises', { exact: true }).click()
  await expect(page.getByRole('radio', { name: 'Remises' })).toBeChecked() // or its colour starts to change during the check
  await page.waitForLoadState('networkidle')
  await check(page, 'report of discounts', project.name)

  await page.goto('/caisses')
  await page.getByLabel('Période').selectOption('30d')
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Exporter en CSV' }).click()])
  expect(await readFile(await file.path(), 'utf8')).toContain('Employé;Ouverte;Fermée')
  await check(page, 'drawers', project.name)
})
