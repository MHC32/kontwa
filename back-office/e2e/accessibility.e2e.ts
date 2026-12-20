import { AxeBuilder } from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { enterDemo } from './demo.ts'

const SCREENS = [
  '/',
  '/tickets',
  '/tickets/1',
  '/caisses',
  '/rapports',
  '/?store=all',
  '/rapports?by=tax',
  '/rapports?by=employee&store=all&period=custom',
  '/articles',
  '/articles?status=low',
  '/articles/nouveau',
  '/stock',
  '/stock/transferts',
  '/stock/transferts/nouveau',
  '/stock/inventaires',
  '/fournisseurs',
  '/fournisseurs/commandes/1',
  '/fournisseurs/commandes/nouveau',
  '/fournisseurs/carnet',
  '/fournisseurs/carnet/1',
  '/clients',
  '/clients/1',
  '/clients/2',
  '/clients/nouveau',
  '/clients/fichier',
  '/cartes',
  '/cartes/nouvelle',
  '/cartes/encaisser',
  '/employes',
  '/employes/heures',
  '/magasins',
  '/reglages',
]

for (const colorScheme of ['light', 'dark'] as const) {
  test(`every screen meets WCAG AA and fits the width, ${colorScheme}`, async ({ page }) => {
    test.setTimeout(300_000) // dozens of screens, each read whole
    await page.emulateMedia({ colorScheme })
    await enterDemo(page)
    for (const screen of SCREENS) {
      await page.goto(screen)
      await page.waitForLoadState('networkidle')
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
      expect
        .soft(
          violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
          screen,
        )
        .toEqual([])
      const [content, width] = await page.evaluate<[number, number]>('[document.documentElement.scrollWidth, innerWidth]')
      expect.soft(content, `${screen} scrolls sideways`).toBeLessThanOrEqual(width)
    }
  })
}

test('the keyboard alone opens and closes a window, and skips the menu', async ({ page, isMobile }) => {
  test.skip(isMobile, 'no keyboard on a phone')
  await enterDemo(page)
  await page.goto('/cartes')
  await page.getByRole('heading', { name: 'Cartes' }).waitFor()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Aller au contenu' })).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  const opener = page.getByRole('link', { name: 'Nouvelle carte' })
  await expect(opener).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Nouvelle carte' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(opener).toBeFocused()
})
