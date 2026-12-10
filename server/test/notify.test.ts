import Database from 'better-sqlite3'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as createNetServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, mock, test } from 'node:test'
import { LANGUAGES, type ChannelFields } from '../../shared/api.ts'
import { activities, log, seen } from '../src/activity.ts'
import { open } from '../src/db.ts'
import { message, Notifier } from '../src/notify.ts'
import { Store } from '../src/store.ts'

const wallet = (name: string, notify = true) => ({
  name,
  type: 'hardware' as const,
  notes: '',
  archived: false,
  excluded: false,
  notify,
  balance: null,
  watch: null,
  node: false,
})

test('the stream: what was done, newest first, in English or Spanish', () => {
  const db = open(':memory:')
  const store = new Store(db)
  const hot = store.addWallet(wallet('Hot'))
  const cold = store.addWallet(wallet('Cold'))

  store.addBalance(hot, { day: '2026-12-01', sats: 150_000_000, note: '' })
  store.addMove({
    from: hot,
    to: cold,
    day: '2026-12-02',
    sats: 100_000,
    fee: 0,
    feeFromAmount: false,
    note: '',
  })
  store.saveWallet(hot, { ...wallet('Spending'), notify: true })

  log(
    db,
    { kind: 'received', txid: 'ef'.repeat(32), sats: 7, confirmed: true },
    cold,
  )

  const page = activities(db, null)

  assert.equal(page.unseen, 1)
  assert.deepEqual(
    page.activities.map(activity => message(activity, 'en')),
    [
      `Cold received 0.00000007 BTC.\nTransaction ${'ef'.repeat(32)}`,
      'Edited Spending.',
      'Moved 0.00100000 BTC from Hot to Cold on 2026-12-02.',
      'Set Hot to 1.50000000 BTC on 2026-12-01.',
      'Added Cold.',
      'Added Hot.',
    ],
  )
  assert.equal(
    message(page.activities[3]!, 'es'),
    'Saldo de Hot indicado en 1,50000000 BTC el 2026-12-01.',
  )

  seen(db, page.activities[0]!.id)
  assert.equal(activities(db, null).unseen, 0)

  for (let i = 0; i < 60; i++) log(db, { kind: 'settings' })

  const first = activities(db, null)
  const rest = activities(db, first.activities.at(-1)!.id)

  assert.equal(first.activities.length, 50)
  assert.equal(first.more, true)
  assert.equal(first.unseen, 0)
  assert.equal(rest.activities.length, 16)
  assert.equal(rest.more, false)
})

test('a message in each language, with its own separators', () => {
  const txid = 'ef'.repeat(32)
  const received = {
    kind: 'received',
    txid,
    sats: 123_456_789_012,
    confirmed: true,
    wallet: 'Cold',
  } as const

  assert.deepEqual(
    LANGUAGES.map(language => message(received, language)),
    [
      `Cold received 1,234.56789012 BTC.\nTransaction ${txid}`,
      `Cold ha recibido 1.234,56789012 BTC.\nTransacción ${txid}`,
      `Cold hat 1.234,56789012 BTC empfangen.\nTransaktion ${txid}`,
      `Portfel Cold otrzymał 1\u00a0234,56789012 BTC.\nTransakcja ${txid}`,
      `Cold a reçu 1\u202f234,56789012 BTC.\nTransaction ${txid}`,
    ],
  )
  assert.equal(
    message(
      {
        kind: 'balance-added',
        sats: 150_000_000,
        day: '2026-12-01',
        wallet: 'Hot',
      },
      'fr',
    ),
    'Solde de Hot fixé à 1,50000000 BTC le 2026-12-01.',
  )
})

test('a deleted wallet keeps its name in the stream; a failed write leaves nothing', () => {
  const db = open(':memory:')
  const store = new Store(db)
  const id = store.addWallet(wallet('Old'))

  assert.throws(() =>
    store.addMove({
      from: id,
      to: store.addWallet(wallet('New')),
      day: '2026-12-02',
      sats: 5,
      fee: 0,
      feeFromAmount: false,
      note: '',
    }),
  )
  store.saveWallet(id, { ...wallet('Old'), archived: true })
  store.deleteWallet(id)

  assert.deepEqual(
    activities(db, null).activities.map(({ kind, wallet, walletId }) => ({
      kind,
      wallet,
      walletId,
    })),
    [
      { kind: 'wallet-deleted', wallet: 'Old', walletId: null },
      { kind: 'wallet-archived', wallet: 'Old', walletId: null },
      { kind: 'wallet-added', wallet: 'New', walletId: 2 },
      { kind: 'wallet-added', wallet: 'Old', walletId: null },
    ],
  )
})

// ntfy and Telegram, as one fake web server.
const posts: { url: string; headers: Record<string, unknown>; body: string }[] =
  []
let failing = false
const web = createServer(async (request, response) => {
  let body = ''

  for await (const chunk of request) body += chunk

  posts.push({ url: request.url ?? '', headers: request.headers, body })

  if (request.url?.startsWith('/bot')) {
    const good = request.url.startsWith(`/bot${TOKEN}/`)

    response
      .writeHead(good ? 200 : 401, { 'content-type': 'application/json' })
      .end(
        JSON.stringify(
          good ? { ok: true } : { ok: false, description: 'Unauthorized' },
        ),
      )
  } else {
    response.writeHead(failing ? 500 : 200).end()
  }
}).listen(0, '127.0.0.1')

// Just enough SMTP to take one message at a time.
const mails: string[] = []
const smtp = createNetServer(socket => {
  let buffer = ''
  let data: string | null = null

  socket.write('220 fake\r\n')
  socket.on('data', chunk => {
    buffer += chunk

    for (let end; (end = buffer.indexOf('\r\n')) >= 0;) {
      const line = buffer.slice(0, end)

      buffer = buffer.slice(end + 2)

      if (data !== null) {
        if (line === '.') {
          mails.push(data)
          data = null
          socket.write('250 queued\r\n')
        } else {
          data += `${line}\n`
        }
      } else if (/^DATA/i.test(line)) {
        data = ''
        socket.write('354 go on\r\n')
      } else if (/^QUIT/i.test(line)) {
        socket.end('221 bye\r\n')
      } else {
        socket.write('250 ok\r\n')
      }
    }
  })
}).listen(0, '127.0.0.1')

await Promise.all([once(web, 'listening'), once(smtp, 'listening')])

after(() => {
  web.closeAllConnections()
  web.close()
  smtp.close()
})

const TOKEN = '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZabc'
const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`
const smtpPort = (smtp.address() as AddressInfo).port
const ntfy = (token = 'tk_secret'): ChannelFields<'ntfy'> => ({
  config: { server: `${base}/`, topic: 'coins', token },
  notices: ['chain'],
  language: 'en',
})
const telegram = (token = TOKEN): ChannelFields<'telegram'> => ({
  config: { token, chat: '42' },
  notices: ['node', 'sync'],
  language: 'es',
})

test('a channel is kept only once its test message goes through, and its secret stays on the server', async () => {
  const db = open(':memory:')
  const notifier = new Notifier(db, null, { telegram: base })

  posts.length = 0
  await notifier.save('ntfy', ntfy())
  assert.deepEqual(
    posts.map(({ url, headers, body }) => ({
      url,
      title: headers['title'],
      authorization: headers['authorization'],
      body,
    })),
    [
      {
        url: '/coins',
        title: 'CoinCounter',
        authorization: 'Bearer tk_secret',
        body: 'CoinCounter can send notifications here.',
      },
    ],
  )

  const { ntfy: page } = notifier.page()

  assert.equal(page?.config.token, '')
  assert.equal(page?.secret, true)
  assert.equal(page?.error, null)

  await notifier.save('ntfy', { ...ntfy(''), notices: ['chain', 'sync'] })
  assert.equal(posts.at(-1)?.headers['authorization'], 'Bearer tk_secret')

  await notifier.save('ntfy', {
    ...ntfy(''),
    config: { server: `${base}/other`, topic: 'coins', token: '' },
  })
  assert.equal(posts.at(-1)?.url, '/other/coins')
  assert.equal(posts.at(-1)?.headers['authorization'], undefined)
  assert.equal(notifier.page().ntfy?.secret, false)

  await assert.rejects(notifier.save('telegram', telegram('')), /BotFather/)
  await assert.rejects(
    notifier.save('telegram', telegram('9:ZZZZZZZZZZZZZZZZZZZZZZZZZZ')),
    (error: Error & { params?: Record<string, string> }) =>
      error.params?.['reason'] === 'Unauthorized',
  )
  assert.equal(notifier.page().telegram, null)

  await assert.rejects(
    notifier.save('email', {
      config: { to: 'me@example.com', smtp: null },
      notices: ['chain'],
      language: 'en',
    }),
    /Enter a mail server/,
  )

  notifier.remove('ntfy')
  assert.equal(notifier.page().ntfy, null)
  assert.deepEqual(
    activities(db, null).activities.map(({ kind }) => kind),
    ['channel-removed', 'channel-saved', 'channel-saved', 'channel-saved'],
  )
})

test('events go to the channels that take them, but not for a silenced wallet', async () => {
  const db = open(':memory:')
  const store = new Store(db)
  const notifier = new Notifier(db, null, { telegram: base })
  const loud = store.addWallet(wallet('Vault'))
  const quiet = store.addWallet(wallet('Spare', false))

  await notifier.save('ntfy', ntfy())
  await notifier.save('telegram', telegram())
  posts.length = 0

  const txid = 'ab'.repeat(32)

  log(db, { kind: 'received', txid, sats: 25_000, confirmed: false }, loud)
  log(db, { kind: 'sent', txid, sats: 1000, confirmed: true }, quiet)
  log(
    db,
    { kind: 'channel-opened', txid, sats: 2_000_000, confirmed: true },
    loud,
  )
  log(db, { kind: 'lightning-received', sats: 1000 }, loud)
  log(db, { kind: 'settings' })
  await notifier.deliver()

  assert.deepEqual(
    posts.map(({ url, body }) => [url, body]),
    [
      [
        '/coins',
        `Vault is receiving 0.00025000 BTC, not yet confirmed.\nTransaction ${txid}`,
      ],
      [
        `/bot${TOKEN}/sendMessage`,
        JSON.stringify({
          chat_id: '42',
          text: `Vault ha abierto un canal de 0,02000000 BTC.\nTransacción ${txid}`,
        }),
      ],
      [
        `/bot${TOKEN}/sendMessage`,
        JSON.stringify({
          chat_id: '42',
          text: 'Vault ha recibido 0,00001000 BTC por Lightning.',
        }),
      ],
    ],
  )

  posts.length = 0
  await notifier.deliver()
  assert.deepEqual(posts, [])
})

test('a failed send shows on the channel and is tried again later', async () => {
  const db = open(':memory:')
  const notifier = new Notifier(db, null, { telegram: base })
  const id = new Store(db).addWallet(wallet('Vault'))
  const received = (sats: number) =>
    log(
      db,
      { kind: 'received', txid: 'cd'.repeat(32), sats, confirmed: true },
      id,
    )

  await notifier.save('ntfy', ntfy())

  try {
    mock.timers.enable({ apis: ['Date'], now: Date.now() })
    failing = true
    received(1)
    received(2)
    await notifier.deliver()
    assert.deepEqual(notifier.page().ntfy?.error, {
      error: 'The notification could not be sent: {reason}',
      params: { reason: 'HTTP 500' },
    })

    failing = false
    posts.length = 0
    await notifier.deliver()
    assert.equal(posts.length, 0)

    mock.timers.setTime(Date.now() + 31_000)
    await notifier.deliver()
    assert.deepEqual(
      posts.map(({ body }) => body.split('\n')[0]),
      ['Vault received 0.00000001 BTC.', 'Vault received 0.00000002 BTC.'],
    )
    assert.equal(notifier.page().ntfy?.error, null)
  } finally {
    failing = false
    mock.timers.reset()
  }
})

test('email through the mail server entered, or the one set where CoinCounter runs', async () => {
  const db = open(':memory:')
  const server = {
    host: '127.0.0.1',
    port: smtpPort,
    security: 'none' as const,
    user: '',
    password: '',
    from: 'coincounter@example.com',
  }

  mails.length = 0
  await new Notifier(db).save('email', {
    config: { to: 'me@example.com', smtp: server },
    notices: ['sync'],
    language: 'en',
  })
  await new Notifier(db, server).save('email', {
    config: { to: 'you@example.com', smtp: null },
    notices: ['sync'],
    language: 'es',
  })

  await new Notifier(db, server).save('email', {
    config: {
      to: 'them@example.com',
      smtp: { ...server, host: 'unused.invalid' },
    },
    notices: ['sync'],
    language: 'en',
  })

  assert.equal(mails.length, 3)
  assert.match(mails[2]!, /^To: them@example\.com$/m)
  assert.match(mails[0]!, /^To: me@example\.com$/m)
  assert.match(
    mails[0]!,
    /^Subject: CoinCounter can send notifications here\.$/m,
  )
  assert.match(mails[1]!, /^To: you@example\.com$/m)
  assert.match(mails[1]!, /CoinCounter puede enviar notificaciones aqu/)
})

test('a channel can take any language, and one saved before German, Polish and French keeps its settings', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'coincounter-'))
  const file = join(dir, 'coincounter.db')
  const migrations = new URL('../migrations/', import.meta.url)
  const before = new Database(file)

  t.after(() => rmSync(dir, { recursive: true }))

  for (const name of readdirSync(migrations).sort()) {
    const number = Number.parseInt(name, 10)

    if (number < 11) {
      before.exec(readFileSync(new URL(name, migrations), 'utf8'))
      before.pragma(`user_version = ${number}`)
    }
  }

  before
    .prepare(
      `INSERT INTO channels (kind, config, notices, language, handled, sent_at)
       VALUES ('telegram', '{"token":"1:a","chat":"42"}', '["sync"]', 'es', 7, '2026-12-01T00:00:00.000Z')`,
    )
    .run()
  before.close()

  const db = open(file)

  assert.deepEqual(db.prepare('SELECT * FROM channels').all(), [
    {
      kind: 'telegram',
      config: '{"token":"1:a","chat":"42"}',
      notices: '["sync"]',
      language: 'es',
      handled: 7,
      sent_at: '2026-12-01T00:00:00.000Z',
      error: null,
    },
  ])
  assert.throws(
    () => db.prepare("UPDATE channels SET language = 'it'").run(),
    /CHECK constraint failed/,
  )

  posts.length = 0
  await new Notifier(db, null, { telegram: base }).save('ntfy', {
    ...ntfy(),
    language: 'pl',
  })
  assert.equal(posts[0]?.body, 'CoinCounter może tu wysyłać powiadomienia.')
  assert.equal(new Notifier(db).page().ntfy?.language, 'pl')
  db.close()
})
