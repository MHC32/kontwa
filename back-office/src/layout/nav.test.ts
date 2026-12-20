import { expect, it } from 'vitest'
import { EVERY_RIGHT } from '../auth/rights'
import { detour, navFor } from './nav'

it('hides the pages a manager may not open, and leads elsewhere from their address', () => {
  const me = { rights: EVERY_RIGHT.filter((r) => r !== 'reports' && r !== 'team') }
  expect(navFor(me).map((p) => p.label)).not.toContain('Accueil')
  expect(detour(me, '/')).toBe('/tickets')
  expect(detour(me, '/employes/heures')).toBe('/tickets')
  expect(detour(me, '/articles/4')).toBeNull()
  // Nobody is left without a page.
  expect(detour({ rights: [] }, '/')).toBe('/caisses')
})
