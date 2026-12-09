import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, mock, test } from 'node:test'
import { activities, FAILING_FOR } from '../src/activity.ts'
import { ledgerCsv } from '../src/csv.ts'
import { open } from '../src/db.ts'
import {
  call,
  NodeWatcher,
  permissions,
  readBalances,
  type Get,
} from '../src/lnd.ts'
import { Problem } from '../src/problem.ts'
import { Store } from '../src/store.ts'

const fake =
  (answers: Record<string, unknown>): Get =>
  async <T>(path: string) => {
    if (!(path in answers)) throw new Error(`unexpected ${path}`)

    return answers[path] as T
  }

const channels = (local: number, unsettled = 0, opening = 0) => ({
  local_balance: { sat: String(local), msat: String(local * 1000) },
  unsettled_local_balance: { sat: String(unsettled) },
  pending_open_local_balance: { sat: String(opening) },
})

test('the wallet and every channel, opening ones included', async () => {
  assert.deepEqual(
    await readBalances(
      fake({
        '/v1/balance/blockchain': { total_balance: '100000' },
        '/v1/balance/channels': {
          ...channels(50_000, 1_000, 20_000),
          local_balance: { sat: '50000', msat: '50000123' },
        },
        '/v1/channels/pending': {
          total_limbo_balance: '7000',
          waiting_close_channels: [],
        },
      }),
    ),
    { onchain: 100_000, lightningMsat: 78_000_123 },
  )
})

const closing = (
  utxos: readonly (readonly [string, number])[],
  transactions: readonly (readonly [string, readonly string[]])[] = [],
) => ({
  '/v1/getinfo': { block_height: 700 },
  '/v1/utxos?min_confs=0&max_confs=2147483647': {
    utxos: utxos.map(([txid, sats]) => ({
      amount_sat: String(sats),
      outpoint: { txid_str: txid },
    })),
  },
  '/v1/transactions?start_height=701&end_height=-1': {
    transactions: transactions.map(([tx_hash, inputs]) => ({
      tx_hash,
      previous_outpoints: inputs.map(outpoint => ({ outpoint })),
    })),
  },
})

test('a cooperative close counts once until LND sees it as final', async () => {
  assert.deepEqual(
    await readBalances(
      fake({
        '/v1/balance/blockchain': { total_balance: '135000' },
        '/v1/balance/channels': channels(0),
        '/v1/channels/pending': {
          total_limbo_balance: '30500',
          waiting_close_channels: [{ closing_txid: 'aa' }],
        },
        ...closing([
          ['aa', 30_000],
          ['bb', 5_000],
        ]),
      }),
    ),
    { onchain: 105_000, lightningMsat: 30_500_000 },
  )
})

test('a force close counts once while its sweep confirms', async () => {
  assert.deepEqual(
    await readBalances(
      fake({
        '/v1/balance/blockchain': { total_balance: '1505000' },
        '/v1/balance/channels': channels(0),
        '/v1/channels/pending': {
          total_limbo_balance: '1496860',
          pending_force_closing_channels: [{ closing_txid: 'cc' }],
        },
        ...closing(
          [
            ['dd', 1_496_395],
            ['ee', 5_000],
            ['ff', 3_605],
          ],
          [
            ['dd', ['cc:1']],
            ['ff', ['cc:0', 'ee:1']],
          ],
        ),
      }),
    ),
    { onchain: 8_605, lightningMsat: 1_496_860_000 },
  )
})

test('an amount that is not whole sats is refused', async () => {
  await assert.rejects(
    readBalances(
      fake({
        '/v1/balance/blockchain': { total_balance: '-1' },
        '/v1/balance/channels': channels(0),
        '/v1/channels/pending': {},
      }),
    ),
    Problem,
  )
})

const dir = mkdtempSync(join(tmpdir(), 'coincounter-lnd-'))

const varint = (value: number): number[] =>
  value < 0x80 ? [value] : [(value & 0x7f) | 0x80, ...varint(value >>> 7)]
const field = (tag: number, value: Uint8Array | string) => {
  const bytes = Buffer.from(value)

  return Buffer.concat([Buffer.from([tag, ...varint(bytes.length)]), bytes])
}

// A macaroon laid out as LND bakes one, allowing each entity its actions.
const baked = (ops: Record<string, readonly string[]>) =>
  Buffer.concat([
    Buffer.from([2]),
    field(1, 'lnd'),
    field(
      2,
      Buffer.concat([
        Buffer.from([3]),
        field(0x0a, Buffer.alloc(16, 7)),
        field(0x12, '0'),
        ...Object.entries(ops).map(([entity, actions]) =>
          field(
            0x1a,
            Buffer.concat([
              field(0x0a, entity),
              ...actions.map(action => field(0x12, action)),
            ]),
          ),
        ),
      ]),
    ),
    Buffer.from([0, 0]),
    field(6, Buffer.alloc(32, 9)),
  ])

const readonly = baked({
  info: ['read'],
  onchain: ['read'],
  offchain: ['read'],
  invoices: ['read'],
})
const admin = baked({ info: ['read'], onchain: ['read', 'write'] })
const macaroon = join(dir, 'readonly.macaroon')
const adminFile = join(dir, 'admin.macaroon')

writeFileSync(macaroon, readonly)
writeFileSync(adminFile, admin)

test('only a macaroon from LND that allows nothing but reading', () => {
  assert.deepEqual(permissions(admin), [
    { entity: 'info', action: 'read' },
    { entity: 'onchain', action: 'read' },
    { entity: 'onchain', action: 'write' },
  ])
  assert.equal(permissions(Buffer.from('0201ab', 'hex')), null)
  assert.equal(permissions(readonly.subarray(0, 20)), null)
})

const certificate = (name: string) => {
  const file = join(dir, `${name}.cert`)

  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      join(dir, `${name}.key`),
      '-out',
      file,
      '-days',
      '2',
      '-subj',
      '/CN=lnd',
    ],
    { stdio: 'ignore' },
  )

  return file
}
const cert = certificate('tls')
const key = join(dir, 'tls.key')
const pem = readFileSync(cert, 'utf8')
const other = readFileSync(certificate('other'), 'utf8')

let reading = { onchain: 0, lightning: 0 }
const seen: string[] = []
const lnd = createServer(
  { key: readFileSync(key), cert: readFileSync(cert) },
  (request, response) => {
    seen.push(`${request.url} ${request.headers['grpc-metadata-macaroon']}`)

    if (request.url === '/v1/null') {
      response.writeHead(500).end('null')

      return
    }

    if (request.url === '/v1/endless') {
      const chunk = Buffer.alloc(1024 * 1024, 0x20)
      const more = () => {
        while (!response.destroyed && response.write(chunk));

        if (!response.destroyed) response.once('drain', more)
      }

      response.writeHead(200)
      more()

      return
    }

    if (request.url === '/v1/trickle') {
      const timer = setInterval(() => response.write(' '), 20)

      response.writeHead(200)
      response.once('close', () => clearInterval(timer))

      return
    }

    const answers: Record<string, unknown> = {
      '/v1/getinfo': {
        alias: 'regtest-node',
        version: '0.21.8-beta commit=v0.21.8-beta',
        block_height: 150,
        synced_to_chain: true,
        chains: [{ chain: 'bitcoin', network: 'regtest' }],
      },
      '/v1/balance/blockchain': { total_balance: String(reading.onchain) },
      '/v1/balance/channels': channels(reading.lightning),
      '/v1/channels/pending': {
        total_limbo_balance: '0',
        waiting_close_channels: [],
      },
    }
    const answer = answers[request.url ?? '']

    response
      .writeHead(answer ? 200 : 404, { 'content-type': 'application/json' })
      .end(JSON.stringify(answer ?? { code: 5, message: 'Not Found' }))
  },
).listen(0, '127.0.0.1')

await once(lnd, 'listening')

const port = (lnd.address() as AddressInfo).port
const address = `127.0.0.1:${port}`
const files = { address, macaroon, cert }
const node = { host: '127.0.0.1', port, macaroon: readonly.toString('hex') }

after(() => {
  lnd.closeAllConnections()
  lnd.close()
  rmSync(dir, { recursive: true })
})

const wallet = (name: string) => ({
  name,
  type: 'lightning' as const,
  notes: '',
  archived: false,
  excluded: false,
  notify: true,
  balance: null,
  watch: null,
  node: false,
})

const at = (day: string) => mock.timers.setTime(Date.parse(`${day}T12:00:00Z`))

test('a wallet kept by hand follows the node from today, a reading a day', async () => {
  const db = open(':memory:')
  const store = new Store(db)
  const nodes = new NodeWatcher(db, () => {}, files)
  const id = store.addWallet(wallet('Node'))
  const entries = () => store.page(id).entries.toReversed()

  store.addBalance(id, { day: '2026-12-01', sats: 40_000, note: '' })
  store.followNode(id)

  assert.throws(
    () => store.addWallet({ ...wallet('Again'), node: true }),
    /already follows/,
  )
  assert.throws(
    () => store.addBalance(id, { day: '2026-12-02', sats: 1, note: '' }),
    /follows your LND node/,
  )

  try {
    mock.timers.enable({ apis: ['Date'] })
    at('2026-12-02')
    reading = { onchain: 30_000, lightning: 20_000 }
    await nodes.sync()
    reading = { onchain: 30_000, lightning: 25_000 }
    await nodes.sync()

    at('2026-12-03')
    await nodes.sync()

    at('2026-12-04')
    reading = { onchain: 10_000, lightning: 25_000 }
    await nodes.sync()
    reading = { onchain: 30_000, lightning: 25_000 }
    await nodes.sync()
  } finally {
    mock.timers.reset()
  }

  assert.deepEqual(
    entries().map(entry => [entry.kind, entry.day, entry.after]),
    [
      ['balance', '2026-12-01', 40_000],
      ['node', '2026-12-02', 55_000],
    ],
  )
  assert.deepEqual(store.page(id).wallet.node, {
    onchain: 30_000,
    lightning: 25_000,
    lightningMsat: 25_000_000,
    syncedAt: store.page(id).wallet.node?.syncedAt,
    error: null,
  })
  assert.ok(seen.every(line => line.endsWith(` ${node.macaroon}`)))
  assert.match(
    ledgerCsv(store.ledger()),
    /2026-12-02,Node,lightning,balance,0\.00055000,,,0\.00015000,0\.00055000,,"LND: on-chain 0\.00030000, Lightning 0\.00025000"/,
  )
  assert.deepEqual(nodes.settings(), { address, fingerprint: '' })
  assert.throws(() => nodes.remove(), /Not allowed/)
})

// The node's error for the wallet following it, once a reading has run; and that the node heard nothing.
const silent = async (nodes: NodeWatcher, db: ReturnType<typeof open>) => {
  const id = new Store(db).addWallet({ ...wallet('Node'), node: true })
  const before = seen.length

  await nodes.sync()

  assert.equal(seen.length, before)

  return new Store(db).page(id).wallet.node?.error?.error ?? ''
}

test('a certificate file the node does not match', async () => {
  const db = open(':memory:')
  const file = join(dir, 'other.cert')

  assert.match(
    await silent(new NodeWatcher(db, () => {}, { ...files, cert: file }), db),
    /does not match its TLS certificate/,
  )
})

test('a macaroon file that allows more than reading', async () => {
  const db = open(':memory:')

  assert.match(
    await silent(
      new NodeWatcher(db, () => {}, { ...files, macaroon: adminFile }),
      db,
    ),
    /allows more than reading/,
  )
})

test('a node from Settings, checked against its TLS certificate', async () => {
  const db = open(':memory:')
  const nodes = new NodeWatcher(db)
  const entered = { address, macaroon: node.macaroon.toUpperCase(), cert: pem }
  const refused = async (
    connection: Partial<typeof entered>,
    error: RegExp,
  ) => {
    const before = seen.length

    await assert.rejects(nodes.save({ ...entered, ...connection }), error)
    assert.equal(seen.length, before)
    assert.equal(nodes.settings().address, '')
  }

  await refused({ cert: other }, /does not match its TLS certificate/)
  await refused({ cert: '' }, /no valid public certificate/)
  await refused({ cert: 'tls.cert' }, /Enter the TLS certificate/)
  await refused({ macaroon: admin.toString('hex') }, /more than reading/)
  await refused({ macaroon: '0201ab' }, /not a macaroon from LND/)
  await refused({ macaroon: 'readonly.macaroon' }, /in hex/)
  await assert.rejects(nodes.check(), /Set up your LND node/)

  assert.deepEqual(await nodes.save(entered), {
    alias: 'regtest-node',
    version: '0.21.8-beta',
    height: 150,
    synced: true,
    mainnet: false,
  })
  assert.deepEqual(nodes.settings(), {
    address,
    fingerprint: new X509Certificate(pem).fingerprint256,
  })
  assert.equal(seen.at(-1), `/v1/getinfo ${node.macaroon}`)

  const store = new Store(db)
  const id = store.addWallet({ ...wallet('Node'), node: true })

  await nodes.sync()
  assert.equal(store.page(id).wallet.node?.error, null)

  nodes.remove()
  assert.deepEqual(nodes.settings(), { address: '', fingerprint: '' })
})

test('an answer that is not an object, or never ends', async () => {
  await assert.rejects(
    call({ ...node, ca: pem }, '/v1/null'),
    /did not answer like an LND node/,
  )
  await assert.rejects(
    call({ ...node, ca: pem }, '/v1/endless'),
    /did not answer like an LND node/,
  )
  await assert.rejects(
    call({ ...node, ca: pem }, '/v1/trickle', 300),
    /could not reach/,
  )
})

test('a change in the node is logged after its first reading; a long failure once, and its end', async () => {
  const db = open(':memory:')
  const store = new Store(db)
  const nodes = new NodeWatcher(db, () => {}, files)
  const broken = new NodeWatcher(db, () => {}, {
    ...files,
    macaroon: join(dir, 'missing.macaroon'),
  })
  const id = store.addWallet({ ...wallet('Node'), node: true })
  const logged = () =>
    activities(db, null)
      .activities.filter(({ kind }) => kind !== 'wallet-added')
      .toReversed()

  try {
    mock.timers.enable({ apis: ['Date'] })
    at('2026-12-05')
    reading = { onchain: 1000, lightning: 500 }
    await nodes.sync()
    await nodes.sync()
    assert.deepEqual(logged(), [])

    reading = { onchain: 800, lightning: 690 }
    await nodes.sync()
    assert.deepEqual(
      logged().map(({ kind, wallet, walletId, ...detail }) => ({
        kind,
        wallet,
        walletId,
        ...('onchain' in detail && {
          onchainChange: detail.onchainChange,
          lightningMsatChange: detail.lightningMsatChange,
        }),
      })),
      [
        {
          kind: 'node',
          wallet: 'Node',
          walletId: id,
          onchainChange: -200,
          lightningMsatChange: 190_000,
        },
      ],
    )

    await broken.sync()
    mock.timers.setTime(Date.now() + FAILING_FOR - 1000)
    await broken.sync()
    assert.equal(logged().length, 1)

    mock.timers.setTime(Date.now() + 2000)
    await broken.sync()
    await broken.sync()
    assert.deepEqual(
      logged()
        .slice(1)
        .map(activity => activity.kind),
      ['sync-failed'],
    )
    assert.match(
      JSON.stringify(logged()[1]),
      /could not read the macaroon or TLS certificate/,
    )

    await nodes.sync()
    await nodes.sync()
    assert.deepEqual(
      logged()
        .slice(1)
        .map(activity => activity.kind),
      ['sync-failed', 'sync-restored'],
    )
  } finally {
    mock.timers.reset()
  }
})
