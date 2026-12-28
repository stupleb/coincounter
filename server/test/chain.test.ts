import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import { hex } from '@scure/base'
import { p2wpkh, Transaction } from '@scure/btc-signer'
import { activities } from '../src/activity.ts'
import { scan, Watcher } from '../src/chain.ts'
import { open } from '../src/db.ts'
import { Store } from '../src/store.ts'
import { output, readWatch, scripthash } from '../src/watch.ts'

const ZPUB =
  'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs'
const WATCH = readWatch(ZPUB, 'wpkh')
const SOMEONE = p2wpkh(new Uint8Array(33).fill(2)).script

const transaction = (
  inputs: readonly (readonly [string, number])[],
  outputs: readonly (readonly [Uint8Array, number])[],
) => {
  const tx = new Transaction({
    allowUnknownInputs: true,
    allowUnknownOutputs: true,
  })

  for (const [txid, index] of inputs) tx.addInput({ txid, index })
  for (const [script, amount] of outputs) {
    tx.addOutput({ script, amount: BigInt(amount) })
  }

  return tx
}

// What an Electrum server's status stands for: null without history, else one hash per history.
const status = (history: readonly unknown[] = []) =>
  history.length ? JSON.stringify(history) : null

// A block header whose timestamp is 2026-12-08 12:00 UTC.
const HEADER = (() => {
  const bytes = new Uint8Array(80)

  new DataView(bytes.buffer).setUint32(
    68,
    Date.parse('2026-12-08T12:00:00Z') / 1000,
    true,
  )

  return hex.encode(bytes)
})()

test('a receive, then a spend with change, seen from the wallet', async () => {
  const receive = output(WATCH, 0, 0).script
  const change = output(WATCH, 1, 0).script
  const funding = transaction([['11'.repeat(32), 0]], [[SOMEONE, 101_000_000]])
  const incoming = transaction([[funding.id, 0]], [[receive, 100_000_000]])
  const spend = transaction(
    [[incoming.id, 0]],
    [
      [SOMEONE, 30_000_000],
      [change, 69_000_000],
    ],
  )
  const raw = new Map(
    [funding, incoming, spend].map(tx => [tx.id, hex.encode(tx.toBytes())]),
  )
  const histories = new Map([
    [scripthash(receive), [{ tx_hash: incoming.id, height: 101 }]],
    [scripthash(change), [{ tx_hash: spend.id, height: 0 }]],
  ])
  const client = {
    request: async <T>(method: string, [param]: readonly unknown[] = []) =>
      (method === 'blockchain.scripthash.subscribe'
        ? status(histories.get(String(param)))
        : method === 'blockchain.scripthash.get_history'
          ? (histories.get(String(param)) ?? [])
          : method === 'blockchain.transaction.get'
            ? raw.get(String(param))
            : HEADER) as T,
  }
  const txs = await scan(client, WATCH, 5, new Map())

  assert.deepEqual(
    txs.toSorted((a, b) => b.height - a.height),
    [
      {
        txid: incoming.id,
        height: 101,
        day: '2026-12-08',
        change: 100_000_000,
        fee: 0,
      },
      {
        txid: spend.id,
        height: 0,
        day: null,
        change: -31_000_000,
        fee: 1_000_000,
      },
    ],
  )
})

test('a single address scans only itself, so change sent elsewhere leaves it', async () => {
  const receive = output(WATCH, 0, 0).script
  const change = output(WATCH, 1, 0).script
  const funding = transaction([['11'.repeat(32), 0]], [[SOMEONE, 101_000_000]])
  const incoming = transaction([[funding.id, 0]], [[receive, 100_000_000]])
  const spend = transaction(
    [[incoming.id, 0]],
    [
      [SOMEONE, 30_000_000],
      [change, 69_000_000],
    ],
  )
  const raw = new Map(
    [funding, incoming, spend].map(tx => [tx.id, hex.encode(tx.toBytes())]),
  )
  const history = [
    { tx_hash: incoming.id, height: 101 },
    { tx_hash: spend.id, height: 102 },
  ]
  const asked: unknown[] = []
  const client = {
    request: async <T>(method: string, [param]: readonly unknown[] = []) => {
      if (method === 'blockchain.scripthash.subscribe') asked.push(param)

      return (
        method === 'blockchain.scripthash.subscribe'
          ? status(history)
          : method === 'blockchain.scripthash.get_history'
            ? history
            : method === 'blockchain.transaction.get'
              ? raw.get(String(param))
              : HEADER
      ) as T
    },
  }
  const txs = await scan(
    client,
    readWatch(output(WATCH, 0, 0).address, 'wpkh'),
    5,
    new Map(),
  )

  assert.deepEqual(asked, [scripthash(receive)])
  assert.deepEqual(
    txs.map(({ txid, change }) => [txid, change]).toSorted(),
    [
      [incoming.id, 100_000_000],
      [spend.id, -100_000_000],
    ].toSorted(),
  )
})

test('a second scan asks again only for statuses, while nothing changed', async () => {
  const receive = output(WATCH, 0, 0).script
  const funding = transaction([['33'.repeat(32), 0]], [[SOMEONE, 70_000]])
  const incoming = transaction([[funding.id, 0]], [[receive, 60_000]])
  const raw = new Map(
    [funding, incoming].map(tx => [tx.id, hex.encode(tx.toBytes())]),
  )
  const histories = new Map([
    [scripthash(receive), [{ tx_hash: incoming.id, height: 101 }]],
  ])
  const asked: string[] = []
  const client = {
    request: async <T>(method: string, [param]: readonly unknown[] = []) => {
      asked.push(method)

      return (
        method === 'blockchain.scripthash.subscribe'
          ? status(histories.get(String(param)))
          : method === 'blockchain.scripthash.get_history'
            ? histories.get(String(param))
            : method === 'blockchain.transaction.get'
              ? raw.get(String(param))
              : HEADER
      ) as T
    },
  }
  const statuses = new Map()
  const first = await scan(client, WATCH, 5, new Map(), statuses)

  asked.length = 0

  const second = await scan(
    client,
    WATCH,
    5,
    new Map(first.map(tx => [tx.txid, tx])),
    statuses,
  )

  assert.deepEqual(second, first)
  assert.ok(asked.length > 0)
  assert.ok(asked.every(method => method === 'blockchain.scripthash.subscribe'))
})

test('a sync reports a receipt when seen and when confirmed, and leaves an unchanged wallet alone', async () => {
  const receive = output(WATCH, 0, 0).script
  const funding = transaction([['22'.repeat(32), 0]], [[SOMEONE, 60_000]])
  const incoming = transaction([[funding.id, 0]], [[receive, 50_000]])
  const raw = new Map(
    [funding, incoming].map(tx => [tx.id, hex.encode(tx.toBytes())]),
  )
  let history: { tx_hash: string; height: number }[] = []
  let dropping = false
  const answer = (method: string, [param]: readonly unknown[]) =>
    method === 'server.version'
      ? ['Fake', '1.4']
      : method === 'server.features'
        ? {
            genesis_hash:
              '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f',
          }
        : method === 'blockchain.scripthash.subscribe'
          ? status(param === scripthash(receive) ? history : [])
          : method === 'blockchain.scripthash.get_history'
            ? param === scripthash(receive)
              ? history
              : []
            : method === 'blockchain.transaction.get'
              ? raw.get(String(param))
              : HEADER
  const electrum = createServer(socket => {
    let buffer = ''

    socket.on('data', chunk => {
      buffer += chunk

      for (let end; (end = buffer.indexOf('\n')) >= 0;) {
        const { id, method, params } = JSON.parse(buffer.slice(0, end)) as {
          id: number
          method: string
          params: unknown[]
        }

        buffer = buffer.slice(end + 1)

        if (dropping && method === 'server.features') {
          socket.destroy()

          return
        }

        socket.write(
          `${JSON.stringify({ jsonrpc: '2.0', id, result: answer(method, params) })}\n`,
        )
      }
    })
  }).listen(0, '127.0.0.1')

  await once(electrum, 'listening')
  after(() => electrum.close())

  const db = open(':memory:')
  const watcher = new Watcher(db, () => {}, {
    address: `127.0.0.1:${(electrum.address() as AddressInfo).port}`,
    tls: false,
    fingerprint: '',
  })

  new Store(db).addWallet({
    name: 'Vault',
    type: 'hardware',
    notes: '',
    archived: false,
    excluded: false,
    notify: true,
    balance: null,
    watch: { key: ZPUB, script: 'wpkh', gap: 5 },
    node: false,
  })

  const received = () =>
    activities(db, null)
      .activities.flatMap(activity =>
        activity.kind === 'received' ? [activity.confirmed] : [],
      )
      .toReversed()
  const writes = db.prepare('SELECT total_changes()').pluck()

  history = [{ tx_hash: incoming.id, height: 0 }]
  await watcher.sync()
  assert.deepEqual(received(), [])

  history = []
  await watcher.sync()
  history = [{ tx_hash: incoming.id, height: 0 }]
  await watcher.sync()
  history = [{ tx_hash: incoming.id, height: 101 }]
  await watcher.sync()
  assert.deepEqual(received(), [false, true])

  const before = writes.get() as number

  await watcher.sync()
  assert.equal((writes.get() as number) - before, 1)
  assert.deepEqual(received(), [false, true])

  dropping = true
  await watcher.sync()
  assert.match(
    JSON.stringify(new Store(db).summary().wallets[0]),
    /could not reach the Electrum server/,
  )
})
