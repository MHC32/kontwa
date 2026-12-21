import * as Notifications from 'expo-notifications'
import { followShop, leaveShop } from '../src/lib/push'
import { fakeApi } from './fakes'

test('the phone follows the shop while its till is open, asks only when told to, and falls silent on a no', async () => {
  const ask = jest.spyOn(Notifications, 'requestPermissionsAsync')
  const calls = fakeApi({ 'PUT /push-tokens': { status: 204 }, 'POST /push-tokens/forget': { status: 204 } })
  await followShop('shift')
  await leaveShop('shift')
  expect(ask).not.toHaveBeenCalled()
  const body = { token: 'phone-token-0000000000' }
  expect(calls.map((c) => [c.method, c.path, c.token, c.body])).toEqual([
    ['PUT', '/push-tokens', 'shift', body],
    ['POST', '/push-tokens/forget', 'shift', body],
  ])

  ask.mockResolvedValueOnce({ granted: false } as never)
  await followShop('shift', true)
  expect(calls).toHaveLength(2)
})
