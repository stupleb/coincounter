import { X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { request } from 'node:https'
import { isIP } from 'node:net'
import { connect } from 'node:tls'
import {
  MAX_SATS,
  type ActivityDetail,
  type ErrorResponse,
  type LndCheck,
  type LndConnection,
  type LndSettings,
} from '../../shared/api.ts'
import { toDay } from '../../shared/days.ts'
import { log, synced } from './activity.ts'
import type { Db } from './db.ts'
import { hostPort, jsonObject } from './electrum.ts'
import { fail, Problem, reason } from './problem.ts'
import { logs } from './logs.ts'

export interface Node {
  readonly host: string
  readonly port: number
  // In hex.
  readonly macaroon: string
  // Certificates in PEM that the node's must chain to, whatever its host name; null for one from a public authority, for its host.
  readonly ca: string | null
}

// Set where CoinCounter runs: the REST address, and the files holding the macaroon and TLS certificate.
export interface LndFiles {
  readonly address: string
  readonly macaroon: string
  readonly cert: string
}

export type Get = <T>(path: string) => Promise<T>

interface Amount {
  readonly sat?: string
  readonly msat?: string
}

interface Closing {
  readonly closing_txid?: string
}

const MINUTE = 60_000

// Far more than a node with thousands of UTXOs answers.
const MAX_BODY = 16 * 1024 * 1024

const unreachable = (cause: unknown) =>
  new Problem(
    502,
    'CoinCounter could not reach the LND node.',
    undefined,
    cause,
  )

const unexpected = () =>
  new Problem(502, 'That server did not answer like an LND node.')

const sats = (value: unknown, max = MAX_SATS) => {
  const amount = Number(value ?? 0)

  if (!Number.isSafeInteger(amount) || amount < 0 || amount > max) {
    throw unexpected()
  }

  return amount
}

const msat = (amount: Amount | undefined) =>
  amount?.msat === undefined
    ? sats(amount?.sat) * 1000
    : sats(amount.msat, Number.MAX_SAFE_INTEGER)

// One GET over its own TLS connection, which sends the macaroon only once the certificate checks out.
export function call<T>(node: Node, path: string, timeout = 15_000) {
  const start = performance.now()

  return new Promise<T>((resolve, reject) => {
    const socket = connect({
      host: node.host,
      port: node.port,
      servername: isIP(node.host) ? undefined : node.host,
      rejectUnauthorized: false,
      ...(node.ca !== null && {
        ca: node.ca,
        checkServerIdentity: () => undefined,
      }),
    })
    const timer = setTimeout(
      () => stop(unreachable(new Error(`no answer in ${timeout / 1000} s`))),
      timeout,
    )
    const stop = (problem: Problem) => {
      clearTimeout(timer)
      socket.destroy()
      reject(problem)
    }

    socket.on('error', error => stop(unreachable(error)))
    socket.once('secureConnect', () => {
      if (!socket.authorized) {
        stop(
          new Problem(
            502,
            node.ca === null
              ? 'The LND node has no valid public certificate for its address. Enter its TLS certificate instead.'
              : 'The certificate of the LND node does not match its TLS certificate.',
          ),
        )

        return
      }

      request(
        {
          host: node.host,
          port: node.port,
          path,
          headers: { 'grpc-metadata-macaroon': node.macaroon },
          createConnection: () => socket,
        },
        response => {
          let text = ''

          response.setEncoding('utf8')
          response.on('data', (chunk: string) => {
            text += chunk

            if (text.length > MAX_BODY) stop(unexpected())
          })
          response.on('error', error => stop(unreachable(error)))
          response.on('end', () => {
            clearTimeout(timer)
            socket.destroy()
            logs.debug(
              `lnd: GET ${path} ${response.statusCode} in ${Math.round(performance.now() - start)} ms`,
            )

            const body = jsonObject(text)

            if (!body) {
              reject(unexpected())
            } else if (response.statusCode === 200) {
              resolve(body as T)
            } else {
              reject(
                new Problem(502, 'The LND node refused a request: {reason}', {
                  reason: String(body['message'] ?? response.statusCode),
                }),
              )
            }
          })
        },
      )
        .on('error', error => stop(unreachable(error)))
        .end()
    })
  })
}

// What the node holds: its on-chain wallet, and its side of every channel, opening and closing ones included.
export async function readBalances(get: Get) {
  const [chain, channels, pending] = await Promise.all([
    get<{ total_balance?: string }>('/v1/balance/blockchain'),
    get<{
      local_balance?: Amount
      unsettled_local_balance?: Amount
      pending_open_local_balance?: Amount
    }>('/v1/balance/channels'),
    get<{
      total_limbo_balance?: string
      waiting_close_channels?: readonly Closing[]
      pending_force_closing_channels?: readonly Closing[]
    }>('/v1/channels/pending'),
  ])
  const closing = new Set(
    [
      ...(pending.waiting_close_channels ?? []),
      ...(pending.pending_force_closing_channels ?? []),
    ].flatMap(channel => channel.closing_txid ?? []),
  )

  return {
    onchain:
      sats(chain.total_balance) -
      (closing.size ? await paidFrom(get, closing) : 0),
    lightningMsat:
      msat(channels.local_balance) +
      msat(channels.unsettled_local_balance) +
      msat(channels.pending_open_local_balance) +
      sats(pending.total_limbo_balance) * 1000,
  }
}

// Until LND counts a close as final, what it paid the wallet, in the closing transaction or an unconfirmed sweep of it, is also the channel's limbo balance.
async function paidFrom(get: Get, closing: ReadonlySet<string>) {
  const { block_height } = await get<{ block_height?: number }>('/v1/getinfo')
  const [{ utxos }, { transactions }] = await Promise.all([
    get<{
      utxos?: readonly {
        amount_sat?: string
        outpoint?: { txid_str?: string }
      }[]
    }>(`/v1/utxos?min_confs=0&max_confs=${2 ** 31 - 1}`),
    get<{
      transactions?: readonly {
        tx_hash?: string
        previous_outpoints?: readonly { outpoint?: string }[]
      }[]
    }>(
      `/v1/transactions?start_height=${Number(block_height ?? 0) + 1}&end_height=-1`,
    ),
  ])
  const sweeps = (transactions ?? []).filter(
    tx =>
      tx.previous_outpoints?.length &&
      tx.previous_outpoints.every(input =>
        closing.has(input.outpoint?.split(':')[0] ?? ''),
      ),
  )
  const from = new Set([...closing, ...sweeps.flatMap(tx => tx.tx_hash ?? [])])

  return (utxos ?? [])
    .filter(utxo => from.has(utxo.outpoint?.txid_str ?? ''))
    .reduce((total, utxo) => total + sats(utxo.amount_sat), 0)
}

interface Tx {
  readonly tx_hash?: string
  readonly amount?: string
  readonly total_fees?: string
  readonly num_confirmations?: number
  readonly block_height?: number
  readonly label?: string
}

interface Invoice {
  readonly add_index?: string
  readonly settle_index?: string
  readonly state?: string
  readonly amt_paid_msat?: string
  readonly r_hash?: string
}

interface Payment {
  readonly payment_index?: string
  readonly payment_hash?: string
  readonly status?: string
  readonly value_msat?: string
  readonly fee_msat?: string
  readonly htlcs?: readonly {
    readonly route?: {
      readonly hops?: readonly { readonly pub_key?: string }[]
    }
  }[]
}

// Where reading the payments of the node with this key carries on from.
export interface Cursor {
  readonly pubkey: string
  // The first block not yet read, and the transactions already reported unconfirmed.
  readonly height: number
  readonly unconfirmed: readonly string[]
  // Invoices are read after this add index; a settlement after this settle index is new.
  readonly invoices: number
  readonly settled: number
  // Payments are read after this index, and from the first of these still in flight.
  readonly payments: number
  readonly inFlight: readonly number[]
}

const PAGE = 1000

const index = (value: unknown) => sats(value, Number.MAX_SAFE_INTEGER)

const signed = (value: unknown) => {
  const amount = Number(value ?? 0)

  if (!Number.isSafeInteger(amount) || Math.abs(amount) > MAX_SATS) {
    throw unexpected()
  }

  return amount
}

// Every invoice or payment after `from`, a page at a time.
async function after<T>(get: Get, path: string, list: string, from: number) {
  const items: T[] = []

  for (let offset = from; ;) {
    const page = await get<Record<string, unknown>>(
      `${path}&index_offset=${offset}`,
    )
    const batch = (page[list] ?? []) as T[]
    const next = index(page['last_index_offset'])

    items.push(...batch)

    if (batch.length < PAGE || next <= offset) return items

    offset = next
  }
}

// A transaction of the node's on-chain wallet as an event, if it is one.
const onchain = (tx: Tx): ActivityDetail | null => {
  const txid = tx.tx_hash ?? ''
  const label = tx.label ?? ''
  const change = signed(tx.amount)
  const confirmed = !!tx.num_confirmations

  if (label.startsWith('0:openchannel')) {
    return change < 0
      ? {
          kind: 'channel-opened',
          txid,
          sats: -change - sats(tx.total_fees),
          confirmed,
        }
      : null
  }

  if (label.startsWith('0:closechannel')) {
    return { kind: 'channel-closed', txid, confirmed }
  }

  // LND labels the rest of its own transactions, sweeps among them, 0:<type>.
  if (label.startsWith('0:') || !change) return null

  return {
    kind: change > 0 ? 'node-received' : 'node-sent',
    txid,
    sats: Math.abs(change),
    confirmed,
  }
}

const IN_FLIGHT = ['IN_FLIGHT', 'INITIATED']

// What the node received and paid since the cursor, and where the next reading carries on; a node not read before starts from now.
export async function readPayments(get: Get, cursor: Cursor | null) {
  const info = await get<{ identity_pubkey?: string; block_height?: number }>(
    '/v1/getinfo',
  )
  const pubkey = String(info.identity_pubkey ?? '')
  const tip = index(info.block_height)
  const unconfirmed = (txs: readonly Tx[]) =>
    txs.filter(tx => !tx.num_confirmations).map(tx => tx.tx_hash ?? '')
  const events: ActivityDetail[] = []

  if (cursor?.pubkey !== pubkey) {
    const [{ transactions = [] }, { invoices = [] }, { payments = [] }] =
      await Promise.all([
        get<{ transactions?: readonly Tx[] }>(
          `/v1/transactions?start_height=${tip + 1}&end_height=-1`,
        ),
        get<{ invoices?: readonly Invoice[] }>(
          '/v1/invoices?reversed=true&num_max_invoices=1',
        ),
        get<{ payments?: readonly Payment[] }>(
          '/v1/payments?reversed=true&max_payments=1',
        ),
      ])

    return {
      events,
      cursor: {
        pubkey,
        height: tip + 1,
        unconfirmed: unconfirmed(transactions),
        invoices: index(invoices[0]?.add_index),
        settled: 0,
        payments: index(payments[0]?.payment_index),
        inFlight: [],
      },
    }
  }

  const [{ transactions = [] }, invoices, payments] = await Promise.all([
    get<{ transactions?: readonly Tx[] }>(
      `/v1/transactions?start_height=${cursor.height}&end_height=-1`,
    ),
    after<Invoice>(
      get,
      `/v1/invoices?num_max_invoices=${PAGE}`,
      'invoices',
      cursor.invoices,
    ),
    after<Payment>(
      get,
      `/v1/payments?max_payments=${PAGE}&include_incomplete=true`,
      'payments',
      Math.min(cursor.payments, ...cursor.inFlight.map(at => at - 1)),
    ),
  ])
  // Paid from the node back to itself, as when rebalancing its channels.
  const circular = new Set(
    payments
      .filter(payment =>
        payment.htlcs?.some(
          htlc => htlc.route?.hops?.at(-1)?.pub_key === pubkey,
        ),
      )
      .map(payment => payment.payment_hash),
  )
  const open = invoices
    .filter(invoice => invoice.state === 'OPEN' || invoice.state === 'ACCEPTED')
    .map(invoice => index(invoice.add_index))

  for (const tx of transactions) {
    const event =
      tx.num_confirmations || !cursor.unconfirmed.includes(tx.tx_hash ?? '')
        ? onchain(tx)
        : null

    if (event) events.push(event)
  }

  for (const invoice of invoices) {
    const sats = Math.floor(index(invoice.amt_paid_msat) / 1000)

    if (
      sats &&
      invoice.state === 'SETTLED' &&
      index(invoice.settle_index) > cursor.settled &&
      !circular.has(Buffer.from(invoice.r_hash ?? '', 'base64').toString('hex'))
    ) {
      events.push({ kind: 'lightning-received', sats })
    }
  }

  for (const payment of payments) {
    const at = index(payment.payment_index)
    const sats = Math.floor(
      (index(payment.value_msat) + index(payment.fee_msat)) / 1000,
    )

    if (
      sats &&
      payment.status === 'SUCCEEDED' &&
      (at > cursor.payments || cursor.inFlight.includes(at)) &&
      !circular.has(payment.payment_hash)
    ) {
      events.push({ kind: 'lightning-sent', sats })
    }
  }

  return {
    events,
    cursor: {
      pubkey,
      height:
        Math.max(
          cursor.height - 1,
          ...transactions.map(tx => index(tx.block_height)),
        ) + 1,
      unconfirmed: unconfirmed(transactions),
      invoices: open.length
        ? Math.min(...open) - 1
        : Math.max(
            cursor.invoices,
            ...invoices.map(invoice => index(invoice.add_index)),
          ),
      settled: Math.max(
        cursor.settled,
        ...invoices.map(invoice => index(invoice.settle_index)),
      ),
      payments: Math.max(
        cursor.payments,
        ...payments.map(payment => index(payment.payment_index)),
      ),
      inFlight: payments
        .filter(payment => IN_FLIGHT.includes(payment.status ?? ''))
        .map(payment => index(payment.payment_index)),
    },
  }
}

// Varints and length-prefixed fields, as both macaroons and protobuf write them.
const reader = (bytes: Uint8Array) => {
  let at = 0

  const varint = () => {
    let value = 0

    for (let shift = 0; shift < 35; shift += 7) {
      const byte = bytes[at++]

      if (byte === undefined) return -1

      value += (byte & 0x7f) * 2 ** shift

      if (byte < 0x80) return value
    }

    return -1
  }

  return {
    more: () => at < bytes.length,
    byte: () => bytes[at++] ?? -1,
    varint,
    field: () => {
      const length = varint()

      if (length < 0 || at + length > bytes.length) return null

      at += length

      return bytes.subarray(at - length, at)
    },
  }
}

// The length-delimited fields of a protobuf message, by number; null when it is not one.
const message = (bytes: Uint8Array) => {
  const read = reader(bytes)
  const fields: [number, Uint8Array][] = []

  while (read.more()) {
    const tag = read.varint()

    if (tag % 8 === 0) {
      if (read.varint() < 0) return null

      continue
    }

    const value = tag % 8 === 2 ? read.field() : null

    if (!value) return null

    fields.push([Math.floor(tag / 8), value])
  }

  return fields
}

const utf8 = (bytes: Uint8Array | undefined) =>
  Buffer.from(bytes ?? []).toString('utf8')

// What an LND macaroon allows, from the operations its identifier lists; null when it is not one.
export function permissions(macaroon: Uint8Array) {
  const read = reader(macaroon)

  if (read.byte() !== 2) return null

  let field = read.byte()

  if (field === 1) {
    read.field()
    field = read.byte()
  }

  const id = field === 2 ? read.field() : null
  // LND's identifier: version 3, then a message whose field 3 holds each operation, an entity (1) and its actions (2).
  const fields = id?.[0] === 3 ? message(id.subarray(1)) : null

  if (!fields) return null

  const allowed: { entity: string; action: string }[] = []

  for (const [number, value] of fields) {
    const op = number === 3 ? message(value) : []

    if (!op) return null

    const entity = utf8(op.find(([part]) => part === 1)?.[1])

    for (const [part, action] of op) {
      if (part === 2) allowed.push({ entity, action: utf8(action) })
    }
  }

  return allowed
}

// Certificates in PEM, once the first parses.
const certificate = (pem: string) => {
  try {
    new X509Certificate(pem)
  } catch {
    fail(400, 'Enter the TLS certificate in PEM, as in tls.cert.')
  }

  return pem.trim()
}

// The macaroon in hex, once it shows itself to be LND's and to allow nothing but reading.
const readOnly = (macaroon: Buffer) => {
  const allowed =
    permissions(macaroon) ?? fail(400, 'That is not a macaroon from LND.')

  if (!allowed.length || allowed.some(({ action }) => action !== 'read')) {
    fail(
      400,
      "That macaroon allows more than reading. Use LND's read-only macaroon, readonly.macaroon.",
    )
  }

  return macaroon.toString('hex')
}

const MACAROON = /^(?:[0-9a-f]{2})+$/i

interface WalletRow {
  readonly id: number
  readonly node_cursor: string | null
}

interface Reading {
  readonly onchain: number
  readonly lightning_msat: number
}

// Keeps the wallet that follows the LND node level with it, a reading a minute.
export class NodeWatcher {
  // Set from LND_REST_SERVER, it takes the place of the node in Settings.
  readonly fixed: LndFiles | null
  private readonly db: Db
  private readonly changed: () => void
  private running: Promise<void> | null = null

  constructor(
    db: Db,
    changed: () => void = () => {},
    fixed: LndFiles | null = null,
  ) {
    this.db = db
    this.changed = changed
    this.fixed = fixed
  }

  start(every = MINUTE) {
    void this.sync()
    setInterval(() => {
      if (!this.running) void this.sync()
    }, every)
  }

  // Reads the node into the wallet following it, if that is `id` or none is given; waits for a reading already running.
  async sync(id?: number): Promise<void> {
    while (this.running) await this.running

    this.running = this.run(id).finally(() => {
      this.running = null
    })

    return this.running
  }

  settings(): LndSettings {
    if (this.fixed) return { address: this.fixed.address, fingerprint: '' }

    const { address, ca } = this.saved()

    return {
      address,
      fingerprint: ca ? new X509Certificate(ca).fingerprint256 : '',
    }
  }

  // Checks the node from Settings or LND_REST_SERVER.
  async check() {
    return this.ask(this.node())
  }

  // Keeps a node in Settings once it answers.
  async save(connection: LndConnection) {
    if (this.fixed) fail(409, 'Not allowed')

    const node = {
      ...(hostPort(connection.address) ??
        fail(400, 'Enter the node as host:port, such as lnd.local:8080.')),
      macaroon: MACAROON.test(connection.macaroon)
        ? readOnly(Buffer.from(connection.macaroon, 'hex'))
        : fail(400, 'Enter the macaroon in hex.'),
      ca: connection.cert ? certificate(connection.cert) : null,
    }
    const check = await this.ask(node)

    this.db
      .prepare('UPDATE settings SET lnd = ?, lnd_macaroon = ?, lnd_cert = ?')
      .run(connection.address, node.macaroon, node.ca ?? '')
    log(this.db, { kind: 'lnd-saved' })
    logs.info(`lnd: node set to ${connection.address} in Settings`)

    return check
  }

  remove() {
    if (this.fixed) fail(409, 'Not allowed')

    this.db
      .prepare("UPDATE settings SET lnd = '', lnd_macaroon = '', lnd_cert = ''")
      .run()
    log(this.db, { kind: 'lnd-removed' })
    logs.info('lnd: node removed from Settings')
  }

  private async ask(node: Node): Promise<LndCheck> {
    const info = await call<{
      alias?: string
      version?: string
      block_height?: number
      synced_to_chain?: boolean
      chains?: readonly { network?: string }[]
    }>(node, '/v1/getinfo')

    return {
      alias: String(info.alias ?? ''),
      version: String(info.version ?? '').split(' ')[0] ?? '',
      height: Number(info.block_height ?? 0),
      synced: !!info.synced_to_chain,
      mainnet: info.chains?.[0]?.network === 'mainnet',
    }
  }

  private saved() {
    const row = this.db
      .prepare('SELECT lnd, lnd_macaroon, lnd_cert FROM settings')
      .get() as { lnd: string; lnd_macaroon: string; lnd_cert: string }

    return {
      address: row.lnd,
      macaroon: row.lnd_macaroon,
      ca: row.lnd_cert || null,
    }
  }

  // Read on every use, so a certificate or macaroon the node renews is picked up.
  private files(fixed: LndFiles) {
    const read = () => {
      try {
        return {
          macaroon: readFileSync(fixed.macaroon),
          ca: certificate(readFileSync(fixed.cert, 'utf8')),
        }
      } catch {
        fail(
          502,
          'CoinCounter could not read the macaroon or TLS certificate of the LND node.',
        )
      }
    }
    const { macaroon, ca } = read()

    return { macaroon: readOnly(macaroon), ca }
  }

  private node(): Node {
    const { address, ...credentials } = this.fixed
      ? { address: this.fixed.address, ...this.files(this.fixed) }
      : this.saved()

    return {
      ...(hostPort(address) ??
        fail(400, 'Set up your LND node in Settings first.')),
      ...credentials,
    }
  }

  private async run(id?: number) {
    const wallet = this.db
      .prepare(
        "SELECT id, node_cursor FROM wallets WHERE node = 'lnd' AND (? IS NULL OR id = ?)",
      )
      .get(id ?? null, id ?? null) as WalletRow | undefined

    if (!wallet) return

    const at = this.fixed?.address ?? this.saved().address
    const start = performance.now()

    try {
      const node = this.node()
      const get = <T>(path: string) => call<T>(node, path)
      const { onchain, lightningMsat } = await readBalances(get)
      const saved: Cursor | null = wallet.node_cursor
        ? JSON.parse(wallet.node_cursor)
        : null
      const { events, cursor } = await readPayments(get, saved)
      const changed = this.db.transaction(() => {
        for (const event of events) log(this.db, event, wallet.id)

        this.db
          .prepare('UPDATE wallets SET node_cursor = ? WHERE id = ?')
          .run(JSON.stringify(cursor), wallet.id)
        synced(this.db, wallet.id, null)

        return this.record(wallet.id, onchain, lightningMsat) || !!events.length
      })()

      logs.info(
        `lnd: ${at}: read in ${Math.round(performance.now() - start)} ms, ${saved?.pubkey === cursor.pubkey ? `events ${events.length}` : 'first reading of this node'}`,
      )

      if (changed) this.changed()
    } catch (error) {
      const problem: ErrorResponse =
        error instanceof Problem
          ? { error: error.message, params: error.params }
          : { error: 'Something went wrong.' }

      logs.warn(`lnd: ${at || 'no node set'}: ${reason(error)}`)

      if (!(error instanceof Problem)) logs.error('lnd:', error)

      synced(this.db, wallet.id, problem)
    }
  }

  // Keeps today's reading unless it matches the day before, and says whether the history changed.
  private record(wallet: number, onchain: number, lightningMsat: number) {
    const day = toDay(Date.now())
    const today = this.db
      .prepare(
        'SELECT onchain, lightning_msat FROM node_balances WHERE wallet_id = ? AND day = ?',
      )
      .get(wallet, day) as Reading | undefined
    const before = this.db
      .prepare(
        'SELECT onchain, lightning_msat FROM node_balances WHERE wallet_id = ? AND day < ? ORDER BY day DESC LIMIT 1',
      )
      .get(wallet, day) as Reading | undefined

    if (
      before?.onchain === onchain &&
      before.lightning_msat === lightningMsat
    ) {
      this.db
        .prepare('DELETE FROM node_balances WHERE wallet_id = ? AND day = ?')
        .run(wallet, day)

      return !!today
    }

    this.db
      .prepare(
        `INSERT INTO node_balances (wallet_id, day, onchain, lightning_msat) VALUES (?, ?, ?, ?)
         ON CONFLICT DO UPDATE SET onchain = excluded.onchain, lightning_msat = excluded.lightning_msat`,
      )
      .run(wallet, day, onchain, lightningMsat)

    return today?.onchain !== onchain || today.lightning_msat !== lightningMsat
  }
}
