import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { once } from 'node:events'
import { createConnection, createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { unwrapEvent } from 'nostr-tools/nip17'
import { decode, npubEncode } from 'nostr-tools/nip19'
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  type NostrEvent,
} from 'nostr-tools/pure'
import { WebSocketServer } from 'ws'
import { open } from '../src/db.ts'
import { Notifier } from '../src/notify.ts'

const RECIPIENT = generateSecretKey()
const NPUB = npubEncode(getPublicKey(RECIPIENT))

// A relay that keeps what it is sent and answers a kind 10050 query with `inbox`, if any.
async function relay(inbox: NostrEvent | null = null) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  const events: NostrEvent[] = []

  server.on('connection', socket =>
    socket.on('message', data => {
      const [type, ...rest] = JSON.parse(String(data)) as [string, ...unknown[]]

      if (type === 'EVENT') {
        const event = rest[0] as NostrEvent

        events.push(event)
        socket.send(JSON.stringify(['OK', event.id, true, '']))
      } else if (type === 'REQ') {
        if (inbox) socket.send(JSON.stringify(['EVENT', rest[0], inbox]))

        socket.send(JSON.stringify(['EOSE', rest[0]]))
      }
    }),
  )
  await once(server, 'listening')

  return {
    url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`,
    port: (server.address() as AddressInfo).port,
    events,
    close: () => server.close(),
  }
}

const fields = (relays: string[]) => ({
  config: { to: NPUB, relays },
  notices: ['chain' as const],
  language: 'en' as const,
})

test('a test message reaches the relays given and the recipient’s own, from a sender shown before the first save and kept', async () => {
  const own = await relay()
  const listed = await relay(
    finalizeEvent(
      {
        kind: 10050,
        created_at: Math.floor(Date.now() / 1000),
        tags: [['relay', own.url]],
        content: '',
      },
      RECIPIENT,
    ),
  )
  const notifier = new Notifier(open(':memory:'))
  const from = notifier.page().nostrSender

  try {
    await notifier.save('nostr', fields([listed.url]))
    await delay(100)

    const wraps = [...listed.events, ...own.events].filter(
      event => event.kind === 1059,
    )

    assert.equal(wraps.length, 2)

    for (const wrap of wraps) {
      const message = unwrapEvent(wrap, RECIPIENT)

      assert.equal(message.content, 'CoinCounter can send notifications here.')
      assert.equal(message.pubkey, decode(from).data)
      assert.deepEqual(wrap.tags, [['p', getPublicKey(RECIPIENT)]])
    }

    assert.deepEqual(
      listed.events
        .filter(event => event.kind === 0)
        .map(event => [event.pubkey, JSON.parse(event.content).name]),
      [[decode(from).data, 'CoinCounter']],
    )
    const nsec = decode(notifier.nostrSecret())

    assert.equal(nsec.type, 'nsec')
    assert.equal(getPublicKey(nsec.data as Uint8Array), decode(from).data)
    assert.deepEqual(notifier.page().nostr?.config, {
      to: NPUB,
      relays: [listed.url],
    })

    notifier.remove('nostr')
    assert.equal(notifier.page().nostrSender, from)
  } finally {
    own.close()
    listed.close()
  }
})

test('a .onion relay needs Tor, and goes through its SOCKS proxy', async () => {
  const hidden = await relay()
  const asked: string[] = []
  // A SOCKS5 proxy that takes every connection to the relay above.
  const socks = createServer(client =>
    client.once('data', () => {
      client.write(Buffer.from([5, 0]))
      client.once('data', request => {
        asked.push(request.subarray(5, 5 + (request[4] ?? 0)).toString())

        const upstream = createConnection(hidden.port, '127.0.0.1', () => {
          client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]))
          client.pipe(upstream).pipe(client)
        })
      })
    }),
  ).listen(0, '127.0.0.1')

  await once(socks, 'listening')

  const dir = mkdtempSync(join(tmpdir(), 'coincounter-tor-'))
  const tor = join(dir, 'tor.json')
  const onion = ['ws://coincounterexample.onion']

  try {
    await assert.rejects(
      new Notifier(open(':memory:')).save('nostr', fields(onion)),
      {
        message:
          'A .onion relay needs Tor. On StartOS, install and start Tor, then save again.',
      },
    )

    const notifier = new Notifier(open(':memory:'), null, {
      socks: `127.0.0.1:${(socks.address() as AddressInfo).port}`,
      tor,
    })

    await notifier.save('nostr', fields(onion))

    assert.deepEqual(new Set(asked), new Set(['coincounterexample.onion']))
    assert.equal(hidden.events.filter(event => event.kind === 1059).length, 1)
    assert.deepEqual(JSON.parse(readFileSync(tor, 'utf8')), {
      onionRelays: true,
    })

    notifier.remove('nostr')
    assert.deepEqual(JSON.parse(readFileSync(tor, 'utf8')), {
      onionRelays: false,
    })
  } finally {
    socks.close()
    hidden.close()
  }
})
