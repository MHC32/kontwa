import { readTill, saveTill } from '../src/lib/saved'
import { keystore } from './fakes'

beforeEach(() => keystore.clear())

test('a till is kept and read back', async () => {
  const till = { storeId: 1, name: 'Boutik Solèy', address: 'Delmas 33', logoId: null, device: 'dev-token' }
  await saveTill(till)
  expect(await readTill()).toEqual(till)
})

test('a damaged entry, or one without its device token, counts as never saved', async () => {
  keystore.set('kontwa.till', '{not json')
  expect(await readTill()).toBeNull()
  keystore.set('kontwa.till', JSON.stringify({ storeId: 1, name: 'Boutik Solèy', device: '' }))
  expect(await readTill()).toBeNull()
})
