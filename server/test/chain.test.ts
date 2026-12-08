import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hex } from '@scure/base'
import { p2wpkh, Transaction } from '@scure/btc-signer'
import { scan } from '../src/chain.ts'
import { output, readWatch, scripthash } from '../src/watch.ts'

const WATCH = readWatch(
  'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs',
  'wpkh',
)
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
      (method === 'blockchain.scripthash.get_history'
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
