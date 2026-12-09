import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type AddressInfo } from 'node:net'
import { test } from 'node:test'
import { Electrum } from '../src/electrum.ts'

// A server that answers the first request with `reply`.
const answering = async (reply: string) => {
  const server = createServer(socket => {
    socket.on('error', () => {})
    socket.once('data', () => socket.write(reply))
  }).listen(0, '127.0.0.1')

  await once(server, 'listening')

  return server
}

for (const [name, reply] of [
  ['a line that is not an object', 'null\n'],
  ['a line that never ends', ' '.repeat(33 * 1024 * 1024)],
]) {
  test(name, async () => {
    const server = await answering(reply)

    try {
      await assert.rejects(
        Electrum.open({
          host: '127.0.0.1',
          port: (server.address() as AddressInfo).port,
          tls: false,
          fingerprint: '',
        }),
        /did not answer like an Electrum server/,
      )
    } finally {
      server.close()
    }
  })
}
