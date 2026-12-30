import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type {
  ElectrumSettings,
  Explorer,
  Summary,
  WalletPage,
} from '../../shared/api.ts'
import { server } from '../src/app.ts'
import { hashPassword, Password } from '../src/auth.ts'
import { open } from '../src/db.ts'
import { Watcher } from '../src/chain.ts'
import { PriceHistory } from '../src/history.ts'
import { NodeWatcher } from '../src/lnd.ts'
import { Notifier } from '../src/notify.ts'
import { PriceFeed } from '../src/prices.ts'
import { Store } from '../src/store.ts'

const dir = mkdtempSync(join(tmpdir(), 'coincounter-'))
const db = open(':memory:')
const password = new Password(join(dir, 'password'))
const serve = (
  watcher: Watcher,
  browser: string | null = null,
  explorer: Explorer | null = null,
) =>
  server(
    db,
    password,
    new PriceFeed(db, []),
    new PriceHistory(db, [], async () => new Map()),
    watcher,
    new NodeWatcher(db),
    new Notifier(db),
    browser,
    explorer,
  ).listen(0, '127.0.0.1')
const http = serve(new Watcher(db))

await once(http, 'listening')

const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api`
let cookie = ''

async function call(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const response = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', cookie, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()

  return {
    status: response.status,
    body: text ? JSON.parse(text) : null,
    cookie: response.headers.get('set-cookie'),
  }
}

const wallet = (name: string, sats: number) => ({
  name,
  type: 'hardware',
  notes: '',
  archived: false,
  excluded: false,
  balance: { day: '2026-01-01', sats, note: '' },
})

after(() => {
  http.closeAllConnections()
  http.close()
  db.close()
  rmSync(dir, { recursive: true })
})

test('signing in', async () => {
  assert.deepEqual((await call('GET', '/session')).body, {
    configured: false,
    authenticated: false,
    idleMinutes: 0,
    fiat: false,
    mempool: [],
  })
  assert.equal((await call('POST', '/login', { password: 'x' })).status, 503)

  password.set(db, await hashPassword('correct horse'))

  assert.equal(statSync(join(dir, 'password')).mode & 0o777, 0o600)
  assert.equal(
    (await call('POST', '/login', { password: 'wrong' })).status,
    401,
  )
  assert.equal((await call('GET', '/summary')).status, 401)

  const login = await call('POST', '/login', { password: 'correct horse' })

  assert.equal(login.status, 200)
  assert.match(login.cookie ?? '', /coincounter_session=.+; .*HttpOnly/)
  assert.doesNotMatch(login.cookie ?? '', /Secure/)
  assert.match(
    (
      await call(
        'POST',
        '/login',
        { password: 'correct horse' },
        { 'x-forwarded-proto': 'https' },
      )
    ).cookie ?? '',
    /; Secure/,
  )
  cookie = login.cookie?.split(';')[0] ?? ''
  assert.equal((await call('GET', '/summary')).status, 200)
})

test('an Electrum server set where CoinCounter runs', async () => {
  const fixed: ElectrumSettings = {
    address: '10.0.3.1:50001',
    tls: false,
    fingerprint: '',
  }
  const own = (await call('GET', '/settings')).body
  const other = serve(new Watcher(db, undefined, fixed))

  await once(other, 'listening')

  const url = `http://127.0.0.1:${(other.address() as AddressInfo).port}/api/settings`
  const headers = { 'content-type': 'application/json', cookie }

  try {
    const page = await (await fetch(url, { headers })).json()

    assert.equal(own.electrumFixed, false)
    assert.deepEqual(page, { ...own, electrum: fixed, electrumFixed: true })
    assert.equal(
      (
        await fetch(url, {
          method: 'PUT',
          headers,
          body: JSON.stringify({
            ...page,
            electrum: {
              address: 'elsewhere:50002',
              tls: true,
              fingerprint: '',
            },
          }),
        })
      ).status,
      204,
    )
    assert.deepEqual((await call('GET', '/settings')).body, own)
  } finally {
    other.closeAllConnections()
    other.close()
  }
})

test('wallets, moves and the total', async () => {
  const hot = (await call('POST', '/wallets', wallet('Hot wallet', 50_000_000)))
    .body.id
  const cold = (
    await call('POST', '/wallets', wallet('Cold storage', 120_000_000))
  ).body.id
  const move = {
    from: hot,
    to: cold,
    day: '2026-02-01',
    sats: 10_000_000,
    fee: 2_000,
    feeFromAmount: false,
    note: '',
  }

  assert.equal((await call('POST', '/moves', move)).status, 201)
  assert.equal(
    ((await call('GET', '/summary')).body as Summary).total,
    169_998_000,
  )

  const overdraft = await call('POST', '/moves', { ...move, sats: 50_000_000 })

  assert.equal(overdraft.status, 400)
  assert.deepEqual(overdraft.body, {
    error: 'That would take {wallet} below zero on {day}.',
    params: { wallet: 'Hot wallet', day: '2026-02-01' },
  })
  assert.equal((await call('DELETE', `/wallets/${hot}`)).status, 409)

  await call('PUT', `/wallets/${cold}`, {
    ...wallet('Cold storage', 0),
    excluded: true,
  })

  assert.equal(
    ((await call('GET', '/summary')).body as Summary).total,
    39_998_000,
  )
})

test('a wallet with history is deleted only once archived', async () => {
  const { id } = (await call('POST', '/wallets', wallet('Old phone', 5000)))
    .body as { id: number }
  const refused = await call('DELETE', `/wallets/${id}`)

  assert.equal(refused.status, 409)
  assert.deepEqual(refused.body, {
    error:
      'Archive {wallet} first. Deleting it removes its history from every past total.',
    params: { wallet: 'Old phone' },
  })

  await call('PUT', `/wallets/${id}`, {
    ...wallet('Old phone', 0),
    archived: true,
  })
  assert.equal((await call('DELETE', `/wallets/${id}`)).status, 204)

  const empty = (
    await call('POST', '/wallets', { ...wallet('Mistake', 0), balance: null })
  ).body as { id: number }

  assert.equal((await call('DELETE', `/wallets/${empty.id}`)).status, 204)
})

test('refusals', async () => {
  assert.equal(
    (await call('POST', '/wallets', { ...wallet('', 0) })).status,
    400,
  )
  assert.equal(
    (
      await call('POST', '/wallets', wallet('Elsewhere', 1), {
        origin: 'http://evil.example',
      })
    ).status,
    403,
  )
  assert.equal(
    (
      await call('POST', '/wallets', {
        ...wallet('Future', 1),
        balance: { day: '2999-01-01', sats: 1, note: '' },
      })
    ).status,
    400,
  )
  assert.equal((await call('GET', '/wallets/999')).status, 404)

  const settings = (await call('GET', '/settings')).body

  assert.equal(
    (
      await call('PUT', '/settings', {
        ...settings,
        electrum: {
          address: 'fulcrum.local:50002',
          tls: true,
          fingerprint: '',
        },
      })
    ).status,
    400,
  )
})

test('exporting every wallet as CSV', async () => {
  await call('POST', '/wallets', {
    ...wallet('=Danger, "quoted"', 0),
    balance: { day: '2026-01-01', sats: 1, note: '-note' },
  })

  const response = await fetch(`${base}/export.csv`, { headers: { cookie } })
  const lines = (await response.text()).split('\r\n')

  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type') ?? '', /^text\/csv/)
  assert.match(
    response.headers.get('content-disposition') ?? '',
    /^attachment; filename=coincounter-\d{4}-\d{2}-\d{2}\.csv$/,
  )
  assert.ok(
    lines
      .slice(1, -1)
      .every(line => /,\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z,$/.test(line)),
  )
  assert.deepEqual(
    lines.map(line => line.replace(/,[^,]*,[^,]*$/, '')),
    [
      'date,wallet,wallet_type,entry,amount,fee,fee_from_amount,change,balance,other_wallet,note,wallet_archived,wallet_excluded,wallet_notes',
      `2026-01-01,"'=Danger, ""quoted""",hardware,balance,0.00000001,,,0.00000001,0.00000001,,'-note,false,false,`,
      '2026-01-01,Cold storage,hardware,balance,1.20000000,,,1.20000000,1.20000000,,,false,true,',
      '2026-02-01,Cold storage,hardware,move_in,0.10000000,0.00002000,false,0.10000000,1.30000000,Hot wallet,,false,true,',
      '2026-01-01,Hot wallet,hardware,balance,0.50000000,,,0.50000000,0.50000000,,,false,false,',
      '2026-02-01,Hot wallet,hardware,move_out,0.10000000,0.00002000,false,-0.10002000,0.39998000,Cold storage,,false,false,',
      '',
    ],
  )
})

test('importing a CSV file: a check, then the import', async () => {
  const post = (query: string, csv: string) =>
    fetch(`${base}/import${query}`, {
      method: 'POST',
      headers: { 'content-type': 'text/csv', cookie },
      body: csv,
    })
  const imported = async () =>
    ((await call('GET', '/summary')).body as Summary).wallets.some(
      ({ name }) => name === 'Imported',
    )
  const csv = 'date,wallet,amount\n2026-03-01,Imported,0.25\n'
  const check = await post('', csv)

  assert.equal(check.status, 200)
  assert.deepEqual(await check.json(), {
    wallets: ['Imported'],
    balances: 1,
    moves: 0,
    skipped: 0,
    issues: [],
  })
  assert.equal(await imported(), false)
  assert.equal((await post('?apply', csv)).status, 200)
  assert.equal(await imported(), true)

  const broken = await post('?apply', 'date,wallet,amount\n2026-03-01,B,lots\n')

  assert.equal(broken.status, 400)
  assert.deepEqual(await broken.json(), {
    error: 'The file has problems, so nothing was imported.',
  })
})

test('the kept daily prices', async () => {
  db.prepare(
    `INSERT INTO daily_prices VALUES
       ('USD', '2026-12-06', 100, 'exchange', '["A","B"]'),
       ('USD', '2026-12-07', 110, 'exchange', '["A"]'),
       ('CAD', '2026-12-07', 150, 'derived', 'USD × ECB')`,
  ).run()

  const coverage = (await call('GET', '/history')).body

  assert.deepEqual(coverage[0], {
    currency: 'USD',
    tracked: true,
    first: '2026-12-06',
    last: '2026-12-07',
    days: 2,
    derived: 0,
  })
  assert.deepEqual(coverage[3], {
    currency: 'CAD',
    tracked: false,
    first: '2026-12-07',
    last: '2026-12-07',
    days: 1,
    derived: 1,
  })
  assert.deepEqual((await call('GET', '/history/USD')).body, [
    { day: '2026-12-07', price: 110, derived: false, exchanges: ['A'] },
    { day: '2026-12-06', price: 100, derived: false, exchanges: ['A', 'B'] },
  ])
  assert.deepEqual((await call('GET', '/history/CAD')).body, [
    { day: '2026-12-07', price: 150, derived: true, exchanges: [] },
  ])
  assert.equal((await call('GET', '/history/XYZ')).status, 404)
})

test('each day’s balance, priced where a price is known', async () => {
  db.prepare("INSERT INTO prices VALUES ('USD', 120, '[\"A\"]', ?)").run(
    new Date().toISOString(),
  )

  const { series, total, wallets, pricing } = (await call('GET', '/summary'))
    .body as Summary
  const index = (day: string) =>
    (Date.parse(day) - Date.parse(series.from)) / 86_400_000
  const usd = series.fiat.find(({ currency }) => currency === 'USD')

  assert.equal(series.from, '2026-01-01')
  assert.equal(
    series.sats.length,
    index(new Date().toISOString().slice(0, 10)) + 1,
  )
  assert.equal(series.sats.at(-1), total)
  assert.equal(usd?.prices[index('2026-12-05')], null)
  assert.equal(usd?.prices[index('2026-12-06')], 100)
  assert.equal(usd?.prices[index('2026-12-07')], 110)
  assert.equal(usd?.prices.at(-1), 120)
  assert.equal(pricing, false)

  const excluded = wallets.find(wallet => wallet.excluded)
  const page = (await call('GET', `/wallets/${excluded?.id}`)).body

  assert.equal(page.series.sats.at(-1), excluded?.sats)
})

test('transaction labels: set on the wallet page, exported and imported as BIP 329', async () => {
  const id = new Store(db).addWallet({
    name: 'Watched',
    type: 'hardware',
    notes: '',
    archived: false,
    excluded: false,
    notify: true,
    balance: null,
    watch: {
      key: 'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs',
      script: 'wpkh',
      gap: 20,
    },
    node: false,
  })
  const txid = 'ab'.repeat(32)
  const other = 'cd'.repeat(32)
  const label = async () =>
    (await call('GET', `/wallets/${id}`)).body.entries.find(
      (entry: { txid?: string }) => entry.txid === txid,
    )?.label
  const upload = async (text: string) => {
    const response = await fetch(`${base}/labels`, {
      method: 'POST',
      headers: { 'content-type': 'application/jsonl', cookie },
      body: text,
    })

    return { status: response.status, body: await response.json() }
  }

  db.prepare(
    "INSERT INTO chain_txs (wallet_id, txid, height, day, change, fee) VALUES (?, ?, 100, '2026-01-02', 5000, 0)",
  ).run(id, txid)

  assert.equal(await label(), '')
  assert.equal(
    (await call('PUT', `/labels/${txid}`, { label: ' Rent ' })).status,
    204,
  )
  assert.equal(await label(), 'Rent')
  assert.match(
    await (await fetch(`${base}/export.csv`, { headers: { cookie } })).text(),
    new RegExp(`,Rent,.*,${txid}`),
  )
  assert.equal(
    await (await fetch(`${base}/labels.jsonl`, { headers: { cookie } })).text(),
    `{"type":"tx","ref":"${txid}","label":"Rent"}\n`,
  )

  assert.deepEqual(
    await upload(
      [
        JSON.stringify({
          type: 'tx',
          ref: txid.toUpperCase(),
          label: 'Salary',
        }),
        JSON.stringify({ type: 'addr', ref: 'bc1qexample', label: 'Cold' }),
        '',
        JSON.stringify({ type: 'tx', ref: other, label: 'Gift', origin: 'x' }),
      ].join('\n'),
    ),
    { status: 200, body: { labels: 2, other: 1 } },
  )
  assert.equal(await label(), 'Salary')
  assert.deepEqual(
    (
      await upload(
        `${JSON.stringify({ type: 'tx', ref: txid, label: 'X' })}\nnot json`,
      )
    ).body,
    { error: 'Line {line} is not a BIP 329 label.', params: { line: '2' } },
  )
  assert.equal(await label(), 'Salary')
  assert.deepEqual(
    (await upload(JSON.stringify({ type: 'addr', ref: 'a', label: 'b' }))).body,
    { error: 'That file holds no transaction labels.' },
  )

  await call('PUT', `/labels/${txid}`, { label: '' })
  assert.equal(await label(), '')
})

test('each reply names the build of the app the server serves', async () => {
  const browser = mkdtempSync(join(dir, 'browser-'))

  writeFileSync(join(browser, 'index.html'), '<!doctype html>')

  const app = serve(new Watcher(db), browser)

  await once(app, 'listening')

  try {
    const { port } = app.address() as AddressInfo

    assert.equal(
      (await fetch(`http://127.0.0.1:${port}/api/session`)).headers.get(
        'x-coincounter-build',
      ),
      createHash('sha256').update('<!doctype html>').digest('hex').slice(0, 16),
    )
    assert.equal(
      (await fetch(`${base}/session`)).headers.get('x-coincounter-build'),
      null,
    )
  } finally {
    app.close()
  }
})

test('a wallet page names the explorer beside CoinCounter, and where it is', async () => {
  const explorer = {
    name: 'bitcoin-ui',
    urls: ['http://10.0.3.1:4080'],
  } as const
  const app = serve(new Watcher(db), null, explorer)

  await once(app, 'listening')

  try {
    const { id } = (await call('POST', '/wallets', wallet('Explorer', 1000)))
      .body as { id: number }
    const at = `http://127.0.0.1:${(app.address() as AddressInfo).port}`
    const page = (await (
      await fetch(`${at}/api/wallets/${id}`, { headers: { cookie } })
    ).json()) as WalletPage

    assert.deepEqual(page.explorer, explorer)
    assert.equal(
      ((await call('GET', `/wallets/${id}`)).body as WalletPage).explorer,
      null,
    )
  } finally {
    app.close()
  }
})

test('the web files go out compressed', async () => {
  const browser = mkdtempSync(join(dir, 'browser-'))

  writeFileSync(join(browser, 'index.html'), '<!doctype html>')
  writeFileSync(join(browser, 'main-ABCDEFGH.js'), 'let a = 1\n'.repeat(500))

  const app = serve(new Watcher(db), browser)

  await once(app, 'listening')

  try {
    const { port } = app.address() as AddressInfo
    const reply = await fetch(`http://127.0.0.1:${port}/main-ABCDEFGH.js`, {
      headers: { 'accept-encoding': 'gzip' },
    })

    assert.equal(reply.headers.get('content-encoding'), 'gzip')
    assert.equal(await reply.text(), 'let a = 1\n'.repeat(500))
  } finally {
    app.close()
  }
})

test('the Nostr sender’s nsec goes only to a signed-in browser', async () => {
  const shown = await call('GET', '/notifications/nostr/key')

  assert.equal(shown.status, 200)
  assert.match(shown.body.nsec, /^nsec1/)
  assert.equal(
    (await call('GET', '/notifications/nostr/key', undefined, { cookie: '' }))
      .status,
    401,
  )
})

test('five wrong passwords lock sign-in, sent at once or not', async () => {
  const statuses = await Promise.all(
    Array.from(
      { length: 8 },
      async () => (await call('POST', '/login', { password: 'wrong' })).status,
    ),
  )

  assert.deepEqual(
    statuses.toSorted(),
    [401, 401, 401, 401, 401, 429, 429, 429],
  )
  assert.equal(
    (await call('POST', '/login', { password: 'correct horse' })).status,
    429,
  )
})
