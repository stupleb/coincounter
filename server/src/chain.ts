import { hex } from '@scure/base'
import { Transaction } from '@scure/btc-signer'
import type { ElectrumSettings, ErrorResponse } from '../../shared/api.ts'
import { toDay } from '../../shared/days.ts'
import { log, synced } from './activity.ts'
import type { Db } from './db.ts'
import { Electrum, serverAt, type Server } from './electrum.ts'
import { fail, Problem, reason } from './problem.ts'
import { output, readWatch, scripthash, type Watch } from './watch.ts'
import { logs } from './logs.ts'

export interface ChainTx {
  readonly txid: string
  readonly height: number
  readonly day: string | null
  readonly change: number
  readonly fee: number
}

type History = readonly { tx_hash: string; height: number }[]

// Each script hash's Electrum status, and the history it stands for.
type Statuses = Map<string, { status: string; history: History }>

const MINUTE = 60_000
const COINBASE = '0'.repeat(64)

const READ = {
  allowUnknownInputs: true,
  allowUnknownOutputs: true,
  disableScriptCheck: true,
}

// Every transaction touching the wallet: its one address, or each chain scanned until `gap` addresses in a row are unused; a history is fetched only when its status changed.
export async function scan(
  client: Pick<Electrum, 'request'>,
  watch: Watch,
  gap: number,
  known: ReadonlyMap<string, ChainTx>,
  statuses: Statuses = new Map(),
): Promise<ChainTx[]> {
  const historyOf = async (script: Uint8Array): Promise<History> => {
    const hash = scripthash(script)
    const status = await client.request<string | null>(
      'blockchain.scripthash.subscribe',
      [hash],
    )

    if (!status) return []

    const kept = statuses.get(hash)

    if (kept?.status === status) return kept.history

    const fetched = await client.request<History>(
      'blockchain.scripthash.get_history',
      [hash],
    )

    statuses.set(hash, { status, history: fetched })

    return fetched
  }
  const mine = new Set<string>()
  const heights = new Map<string, number>()

  if (watch.address) {
    mine.add(hex.encode(watch.address.script))

    for (const { tx_hash, height } of await historyOf(watch.address.script)) {
      heights.set(tx_hash, Math.max(height, 0))
    }
  }

  for (const chain of watch.address ? [] : ([0, 1] as const)) {
    let index = 0
    let unused = 0

    while (unused < gap) {
      const outputs = Array.from({ length: gap - unused }, (_, offset) =>
        output(watch, chain, index + offset),
      )
      const histories = await Promise.all(
        outputs.map(({ script }) => historyOf(script)),
      )

      for (const [offset, history] of histories.entries()) {
        mine.add(hex.encode(outputs[offset]?.script ?? new Uint8Array()))
        unused = history.length ? 0 : unused + 1

        for (const { tx_hash, height } of history) {
          heights.set(tx_hash, Math.max(height, 0))
        }
      }

      index += outputs.length
    }
  }

  const transactions = new Map<string, Promise<Transaction>>()
  const transaction = (txid: string) => {
    const found =
      transactions.get(txid) ??
      client
        .request<string>('blockchain.transaction.get', [txid])
        .then(raw => Transaction.fromRaw(hex.decode(raw), READ))

    transactions.set(txid, found)

    return found
  }
  const days = new Map<number, Promise<string>>()
  const day = (height: number) => {
    const found =
      days.get(height) ??
      client
        .request<string>('blockchain.block.header', [height])
        .then(header => {
          const bytes = hex.decode(header)

          return toDay(
            new DataView(bytes.buffer, bytes.byteOffset).getUint32(68, true) *
              1000,
          )
        })

    days.set(height, found)

    return found
  }

  return Promise.all(
    [...heights].map(async ([txid, height]): Promise<ChainTx> => {
      const old = known.get(txid)

      if (old?.height === height) return old

      const confirmed = height ? await day(height) : null

      if (old) return { ...old, height, day: confirmed }

      const tx = await transaction(txid)
      let received = 0n
      let spent = 0n
      let inputs = 0n
      let outputs = 0n
      let all = true

      for (let index = 0; index < tx.outputsLength; index++) {
        const { amount = 0n, script = new Uint8Array() } = tx.getOutput(index)

        outputs += amount

        if (mine.has(hex.encode(script))) received += amount
      }

      for (let index = 0; index < tx.inputsLength; index++) {
        const input = tx.getInput(index)
        const previous = hex.encode(input.txid ?? new Uint8Array())

        if (previous === COINBASE) {
          all = false
          continue
        }

        const { amount = 0n, script = new Uint8Array() } = (
          await transaction(previous)
        ).getOutput(input.index ?? 0)

        inputs += amount

        if (mine.has(hex.encode(script))) {
          spent += amount
        } else {
          all = false
        }
      }

      return {
        txid,
        height,
        day: confirmed,
        change: Number(received - spent),
        fee: all && spent > 0n ? Number(inputs - outputs) : 0,
      }
    }),
  )
}

interface WatchRow {
  readonly id: number
  readonly watch: string
  readonly gap: number
  readonly synced_at: string | null
}

// Keeps watch-only wallets level with the user's own Electrum server.
export class Watcher {
  // Set from ELECTRUM_SERVER, it takes the place of the server in Settings.
  readonly fixed: ElectrumSettings | null
  private readonly db: Db
  private readonly changed: () => void
  private running: Promise<void> | null = null
  private readonly statuses: Statuses = new Map()

  constructor(
    db: Db,
    changed: () => void = () => {},
    fixed: ElectrumSettings | null = null,
  ) {
    this.db = db
    this.changed = changed
    this.fixed = fixed
  }

  // Syncs every watch-only wallet now and every minute, while a server is set.
  start(every = MINUTE) {
    const tick = () => {
      if (this.server() && !this.running) void this.sync()
    }

    tick()
    setInterval(tick, every)
  }

  // Syncs one wallet, or every watch-only wallet; waits for a sync already running.
  async sync(id?: number): Promise<void> {
    while (this.running) await this.running

    this.running = this.run(id).finally(() => {
      this.running = null
    })

    return this.running
  }

  private server(): Server | null {
    if (this.fixed) return serverAt(this.fixed)

    const row = this.db
      .prepare(
        'SELECT electrum, electrum_tls AS tls, electrum_fingerprint AS fingerprint FROM settings',
      )
      .get() as { electrum: string; tls: number; fingerprint: string }
    return serverAt({
      address: row.electrum,
      tls: !!row.tls,
      fingerprint: row.fingerprint,
    })
  }

  private watched(id?: number) {
    return this.db
      .prepare(
        'SELECT id, watch, gap, synced_at FROM wallets WHERE watch IS NOT NULL AND (? IS NULL OR id = ?)',
      )
      .all(id ?? null, id ?? null) as WatchRow[]
  }

  private async run(id?: number) {
    const wallets = this.watched(id)
    const server = this.server()

    if (!wallets.length) return

    if (!server) {
      logs.warn('electrum: no server set')
      this.fail(
        wallets,
        new Problem(400, 'Set up your Electrum server in Settings first.'),
      )

      return
    }

    const at = `${server.host}:${server.port}${server.tls ? ' (TLS)' : ''}`
    const start = performance.now()
    let client: Electrum | null = null

    try {
      client = await Electrum.open(server)

      const mainnet = await client.mainnet()
      let changed = 0

      for (const wallet of wallets) {
        try {
          if (await this.update(client, wallet, mainnet)) changed++
        } catch (error) {
          logs.warn(`electrum: ${at}: wallet ${wallet.id}: ${reason(error)}`)
          this.fail([wallet], error)
        }
      }

      logs.info(
        `electrum: ${at}, ${client.software}: synced in ${Math.round(performance.now() - start)} ms, wallets ${wallets.length}, changed ${changed}`,
      )

      if (changed) this.changed()
    } catch (error) {
      logs.warn(`electrum: ${at}: ${reason(error)}`)
      this.fail(wallets, error)
    } finally {
      client?.close()
    }
  }

  // Replaces the wallet's transactions with the chain's, and says whether they changed.
  private async update(client: Electrum, wallet: WatchRow, mainnet: boolean) {
    const watch = readWatch(wallet.watch, 'wpkh')

    if (watch.test === mainnet) {
      fail(
        400,
        'That key or address is for a different network than the Electrum server.',
      )
    }

    const known = new Map(
      (
        this.db
          .prepare(
            'SELECT txid, height, day, change, fee FROM chain_txs WHERE wallet_id = ?',
          )
          .all(wallet.id) as ChainTx[]
      ).map(tx => [tx.txid, tx]),
    )
    const txs = await scan(client, watch, wallet.gap, known, this.statuses)
    const before = JSON.stringify([...known.values()].toSorted(order))
    const after = JSON.stringify(txs.toSorted(order))

    const insert = this.db.prepare(
      'INSERT INTO chain_txs (wallet_id, txid, height, day, change, fee) VALUES (?, ?, ?, ?, ?, ?)',
    )

    this.db.transaction(() => {
      if (before !== after) {
        this.db
          .prepare('DELETE FROM chain_txs WHERE wallet_id = ?')
          .run(wallet.id)

        for (const tx of txs) {
          insert.run(wallet.id, tx.txid, tx.height, tx.day, tx.change, tx.fee)

          const was = known.get(tx.txid)

          // A wallet's first sync, after it is added or its key or gap limit changes, reports nothing.
          if (
            wallet.synced_at &&
            tx.change &&
            (!was || (was.height === 0 && tx.height > 0))
          ) {
            log(
              this.db,
              {
                kind: tx.change > 0 ? 'received' : 'sent',
                txid: tx.txid,
                sats: Math.abs(tx.change),
                confirmed: tx.height > 0,
              },
              wallet.id,
            )
          }
        }
      }

      synced(this.db, wallet.id, null)
    })()

    return before !== after
  }

  private fail(wallets: readonly WatchRow[], error: unknown) {
    const problem: ErrorResponse =
      error instanceof Problem
        ? { error: error.message, params: error.params }
        : { error: 'Something went wrong.' }

    if (!(error instanceof Problem)) logs.error('electrum:', error)

    for (const { id } of wallets) synced(this.db, id, problem)
  }
}

const order = (a: ChainTx, b: ChainTx) => a.txid.localeCompare(b.txid)
