import { expect, test } from 'bun:test'
import { checkPublic } from '../server/unsubscribe.ts'

// a one-click unsubscribe is a POST from the server: never to this machine or the LAN
test('private and loopback hosts are refused', async () => {
  for (const host of ['localhost', '127.0.0.1', '10.1.2.3', '192.168.0.1', '172.20.0.1', '169.254.169.254', '100.64.0.1', '[::1]', '[fd00::1]', '[::ffff:127.0.0.1]'])
    await expect(checkPublic(host)).rejects.toThrow()
})

test('a public address passes', async () => {
  await checkPublic('93.184.215.14')
  await checkPublic('[2606:4700::1111]')
})

test('a host that does not resolve is refused', async () => {
  await expect(checkPublic('nothing.invalid')).rejects.toThrow('does not exist')
})
