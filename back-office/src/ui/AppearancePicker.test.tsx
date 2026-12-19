import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AppearancePicker } from './AppearancePicker'

it('paints the page in the chosen colour and mode, and remembers both', async () => {
  const page = document.documentElement.dataset
  render(<AppearancePicker />)
  expect([page.palette, page.theme]).toEqual(['aube', 'light'])
  expect(screen.getByRole('radio', { name: 'Comme l’appareil' })).toBeChecked()

  const user = userEvent.setup()
  await user.click(screen.getByRole('radio', { name: 'Lavande' }))
  await user.click(screen.getByRole('radio', { name: 'Sombre' }))
  expect([page.palette, page.theme]).toEqual(['lavande', 'dark'])
  expect([localStorage.getItem('kontwa-palette'), localStorage.getItem('kontwa-theme')]).toEqual(['lavande', 'dark'])
})
