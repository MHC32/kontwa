import { expect, type Page } from '@playwright/test'

/** Enters the fictional shop the way a recruiter does: one click, no account. */
export async function enterDemo(page: Page) {
  await page.goto('/connexion')
  await page.getByRole('button', { name: 'Entrer dans la boutique de démonstration' }).click()
  await expect(page.getByRole('heading', { name: /Bonjour/ })).toBeVisible()
}
