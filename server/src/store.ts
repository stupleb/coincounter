import {
  GAP_LIMIT,
  type BalanceFields,
  type Coverage,
  type Currency,
  type DailyPrice,
  type Entry,
  type ImportIssue,
  type ImportPlan,
  type MoveFields,
  type NewWallet,
  type Price,
  type Series,
  type Settings,
  type Summary,
  type WalletFields,
  type WalletPage,
  type WalletType,
  type ErrorResponse,
  type NodeInfo,
  type WatchFields,
  type WatchInfo,
} from '../../shared/api.ts'
import { after, toDay } from '../../shared/days.ts'
import { log } from './activity.ts'
import type { Db } from './db.ts'
import type { Item, MoveItem, Rows } from './import.ts'
import type { Label } from './labels.ts'
import {
  chain,
  daily,
  timeline,
  type BalanceRow,
  type ChainRow,
  type MoveRow,
  type NodeRow,
} from './ledger.ts'
import { fail, type Message } from './problem.ts'
import { output, readWatch } from './watch.ts'

interface WalletRow {
  readonly id: number
  readonly name: string
  readonly type: WalletType
  readonly notes: string
  readonly archived: number
  readonly excluded: number
  readonly notify: number
  readonly watch: string | null
  readonly node: string | null
  readonly gap: number
  readonly synced_at: string | null
  readonly sync_error: string | null
}

const syncError = (row: WalletRow) =>
  row.sync_error ? (JSON.parse(row.sync_error) as ErrorResponse) : null

const watchInfo = (
  row: WalletRow,
  descriptor: string,
  txs: readonly ChainRow[],
): WatchInfo => {
  const watch = readWatch(descriptor, 'wpkh')

  return {
    script: watch.script,
    multisig: watch.multisig && {
      threshold: watch.multisig.threshold,
      keys: watch.keys.length,
    },
    gap: row.gap,
    first: output(watch, 0, 0).address,
    syncedAt: row.synced_at,
    error: syncError(row),
    pending: txs
      .filter(tx => tx.wallet_id === row.id && tx.day === null)
      .reduce((total, tx) => total + tx.change, 0),
  }
}

const nodeInfo = (row: WalletRow, readings: readonly NodeRow[]): NodeInfo => {
  const last = readings.findLast(reading => reading.wallet_id === row.id)

  return {
    onchain: last?.onchain ?? 0,
    lightning: Math.floor((last?.lightning_msat ?? 0) / 1000),
    lightningMsat: last?.lightning_msat ?? 0,
    syncedAt: row.synced_at,
    error: syncError(row),
  }
}

const FOLLOWS =
  '{wallet} follows your LND node, so its balance comes from there.'

const sourceFits = (type: WalletType, watched: boolean, node: boolean) => {
  if (watched && type === 'lightning') {
    fail(400, "A Lightning wallet can't be watch-only.")
  }

  if (node && type !== 'lightning') {
    fail(400, 'Only a Lightning wallet can follow your LND node.')
  }
}

interface PriceRow {
  readonly currency: Currency
  readonly price: number
  readonly sources: string
  readonly fetched_at: string
}

const walletParams = (wallet: WalletFields) => ({
  name: wallet.name,
  type: wallet.type,
  notes: wallet.notes,
  archived: Number(wallet.archived),
  excluded: Number(wallet.excluded),
  notify: Number(wallet.notify),
})

const amount = ({ day, sats }: { day: string; sats: number }) => ({
  day,
  sats,
})

const moveParams = (move: MoveFields) => ({
  from: move.from,
  to: move.to,
  day: move.day,
  sats: move.sats,
  fee: move.fee,
  feeFromAmount: Number(move.feeFromAmount),
  note: move.note,
})

const issue = (
  error: Message,
  params: Readonly<Record<string, string>>,
  line?: number,
): ImportIssue => ({ ...(line && { line }), error, params })

// Carries a checked import's plan out of the transaction it rolls back.
class Undo {
  readonly plan: ImportPlan

  constructor(plan: ImportPlan) {
    this.plan = plan
  }
}

export class Store {
  private readonly db: Db

  constructor(db: Db) {
    this.db = db
  }

  summary(): Omit<Summary, 'pricing'> {
    const ledger = this.ledger()
    const counted = ledger.filter(({ wallet }) => !wallet.excluded)
    const prices = this.prices()

    return {
      total: counted.reduce((total, { wallet }) => total + wallet.sats, 0),
      wallets: ledger.map(({ wallet }) => wallet),
      prices,
      series: this.series(
        counted.map(({ entries }) => entries),
        prices,
      ),
    }
  }

  page(id: number): Omit<WalletPage, 'explorer'> {
    const { wallet, entries } =
      this.ledger().find(({ wallet }) => wallet.id === id) ??
      fail(404, 'Not found')
    const prices = this.prices()

    return {
      wallet,
      msat: this.settings().msat,
      entries: entries.toReversed(),
      prices,
      series: this.series([entries], prices),
    }
  }

  coverage(): Coverage[] {
    return (
      this.db
        .prepare(
          `SELECT c.code AS currency, c.tracked, min(d.day) AS first, max(d.day) AS last,
                  count(d.day) AS days, count(d.day) FILTER (WHERE d.source = 'derived') AS derived
           FROM currencies c LEFT JOIN daily_prices d ON d.currency = c.code
           GROUP BY c.code ORDER BY c.position`,
        )
        .all() as (Omit<Coverage, 'tracked'> & { tracked: number })[]
    ).map(row => ({ ...row, tracked: !!row.tracked }))
  }

  // Newest first.
  dailyPrices(currency: Currency): DailyPrice[] {
    return (
      this.db
        .prepare(
          'SELECT day, price, source, detail FROM daily_prices WHERE currency = ? ORDER BY day DESC',
        )
        .all(currency) as {
        day: string
        price: number
        source: string
        detail: string
      }[]
    ).map(({ day, price, source, detail }) => ({
      day,
      price,
      derived: source === 'derived',
      exchanges: source === 'derived' ? [] : (JSON.parse(detail) as string[]),
    }))
  }

  // The latest price in each tracked currency, none while fiat is off.
  prices(): Price[] {
    return (
      this.db
        .prepare(
          `SELECT p.currency, p.price, p.sources, p.fetched_at
           FROM prices p JOIN currencies c ON c.code = p.currency JOIN settings s
           WHERE c.tracked = 1 AND s.fiat = 1
           ORDER BY c.position`,
        )
        .all() as PriceRow[]
    ).map(row => ({
      currency: row.currency,
      price: row.price,
      sources: JSON.parse(row.sources) as string[],
      fetchedAt: row.fetched_at,
    }))
  }

  addWallet(wallet: NewWallet): number {
    const watch = wallet.watch
      ? readWatch(wallet.watch.key, wallet.watch.script).descriptor
      : null
    const node = wallet.node && !watch ? 'lnd' : null

    sourceFits(wallet.type, !!watch, !!node)

    if (node) this.nodeFree()

    return this.db.transaction(() => {
      const id = Number(
        this.db
          .prepare(
            `INSERT INTO wallets (name, type, notes, archived, excluded, notify, watch, gap, node)
             VALUES (@name, @type, @notes, @archived, @excluded, @notify, @watch, @gap, @node)`,
          )
          .run({
            ...walletParams(wallet),
            watch,
            gap: wallet.watch?.gap ?? GAP_LIMIT,
            node,
          }).lastInsertRowid,
      )

      if (wallet.balance && !watch && !node) {
        this.insertBalance(id, wallet.balance)
      }

      log(this.db, { kind: 'wallet-added' }, id)

      return id
    })()
  }

  // Has a wallet kept by hand follow the LND node from today, keeping its history so far.
  followNode(id: number) {
    const name = this.name(id)
    const { watched, type } = this.db
      .prepare(
        'SELECT watch IS NOT NULL AS watched, type FROM wallets WHERE id = ?',
      )
      .get(id) as { watched: number; type: WalletType }

    if (watched) {
      fail(
        400,
        '{wallet} is watch-only, so its history comes from the chain.',
        {
          wallet: name,
        },
      )
    }

    sourceFits(type, false, true)
    this.nodeFree()
    this.db
      .prepare(
        "UPDATE wallets SET node = 'lnd', synced_at = NULL, sync_error = NULL WHERE id = ?",
      )
      .run(id)
    log(this.db, { kind: 'wallet-following' }, id)
  }

  // Starts watching a wallet kept by hand, or changes what a watched one watches.
  watchWallet(id: number, fields: WatchFields) {
    const name = this.name(id)
    const {
      watch: current,
      node,
      type,
    } = this.db
      .prepare('SELECT watch, node, type FROM wallets WHERE id = ?')
      .get(id) as {
      watch: string | null
      node: string | null
      type: WalletType
    }

    if (node) fail(400, FOLLOWS, { wallet: name })

    sourceFits(type, true, false)

    const descriptor = fields.key
      ? readWatch(fields.key, fields.script).descriptor
      : (current ?? fail(400, 'Check the form and try again.'))
    const moves = this.db
      .prepare(
        'SELECT count(*) FROM moves WHERE @id IN (from_wallet_id, to_wallet_id)',
      )
      .pluck()
      .get({ id })

    if (moves) {
      fail(
        409,
        '{wallet} has moves. Delete them first, or add a new watch-only wallet.',
        { wallet: name },
      )
    }

    this.db.transaction(() => {
      this.db.prepare('DELETE FROM balances WHERE wallet_id = ?').run(id)

      if (descriptor !== current) {
        this.db.prepare('DELETE FROM chain_txs WHERE wallet_id = ?').run(id)
      }

      this.db
        .prepare(
          'UPDATE wallets SET watch = ?, gap = ?, synced_at = NULL, sync_error = NULL WHERE id = ?',
        )
        .run(descriptor, fields.gap, id)
      log(this.db, { kind: 'wallet-watched' }, id)
    })()
  }

  saveWallet(id: number, wallet: WalletFields) {
    const { archived, watched, node } = (this.db
      .prepare(
        'SELECT archived, watch IS NOT NULL AS watched, node IS NOT NULL AS node FROM wallets WHERE id = ?',
      )
      .get(id) ?? fail(404, 'Not found')) as {
      archived: number
      watched: number
      node: number
    }

    sourceFits(wallet.type, !!watched, !!node)
    this.db
      .prepare(
        `UPDATE wallets
         SET name = @name, type = @type, notes = @notes, archived = @archived, excluded = @excluded, notify = @notify
         WHERE id = @id`,
      )
      .run({ id, ...walletParams(wallet) })
    log(
      this.db,
      {
        kind:
          !!archived === wallet.archived
            ? 'wallet-edited'
            : wallet.archived
              ? 'wallet-archived'
              : 'wallet-unarchived',
      },
      id,
    )
  }

  deleteWallet(id: number) {
    const name = this.name(id)
    const moves = this.db
      .prepare(
        'SELECT count(*) FROM moves WHERE @id IN (from_wallet_id, to_wallet_id)',
      )
      .pluck()
      .get({ id })

    if (moves) {
      fail(
        409,
        '{wallet} has moves. Delete them first, or archive the wallet instead.',
        { wallet: name },
      )
    }

    const { archived, entries } = this.db
      .prepare(
        `SELECT archived,
           (SELECT count(*) FROM balances WHERE wallet_id = @id)
           + (SELECT count(*) FROM chain_txs WHERE wallet_id = @id)
           + (SELECT count(*) FROM node_balances WHERE wallet_id = @id) AS entries
         FROM wallets WHERE id = @id`,
      )
      .get({ id }) as { archived: number; entries: number }

    if (entries && !archived) {
      fail(
        409,
        'Archive {wallet} first. Deleting it removes its history from every past total.',
        { wallet: name },
      )
    }

    this.db.transaction(() => {
      log(this.db, { kind: 'wallet-deleted' }, id)
      this.db.prepare('DELETE FROM wallets WHERE id = ?').run(id)
    })()
  }

  addBalance(wallet: number, balance: BalanceFields) {
    this.name(wallet)
    this.byHand([wallet])
    this.change([wallet], () => {
      this.insertBalance(wallet, balance)
      log(this.db, { kind: 'balance-added', ...amount(balance) }, wallet)
    })
  }

  saveBalance(id: number, balance: BalanceFields) {
    const wallet = this.balance(id).wallet_id

    this.change([wallet], () => {
      this.db
        .prepare(
          'UPDATE balances SET day = @day, sats = @sats, note = @note WHERE id = @id',
        )
        .run({ id, ...balance })
      log(this.db, { kind: 'balance-edited', ...amount(balance) }, wallet)
    })
  }

  deleteBalance(id: number) {
    const old = this.balance(id)

    this.change([old.wallet_id], () => {
      this.db.prepare('DELETE FROM balances WHERE id = ?').run(id)
      log(this.db, { kind: 'balance-deleted', ...amount(old) }, old.wallet_id)
    })
  }

  addMove(move: MoveFields) {
    this.name(move.from)
    this.name(move.to)
    this.byHand([move.from, move.to])
    this.change([move.from, move.to], () => {
      this.db
        .prepare(
          `INSERT INTO moves (from_wallet_id, to_wallet_id, day, sats, fee_sats, fee_from_amount, note)
           VALUES (@from, @to, @day, @sats, @fee, @feeFromAmount, @note)`,
        )
        .run(moveParams(move))
      this.logMove('move-added', move.from, move.to, move)
    })
  }

  saveMove(id: number, move: MoveFields) {
    const old = this.move(id)

    this.name(move.from)
    this.name(move.to)
    this.byHand([move.from, move.to])
    this.change(
      [old.from_wallet_id, old.to_wallet_id, move.from, move.to],
      () => {
        this.db
          .prepare(
            `UPDATE moves
             SET from_wallet_id = @from, to_wallet_id = @to, day = @day, sats = @sats,
                 fee_sats = @fee, fee_from_amount = @feeFromAmount, note = @note
             WHERE id = @id`,
          )
          .run({ id, ...moveParams(move) })
        this.logMove('move-edited', move.from, move.to, move)
      },
    )
  }

  deleteMove(id: number) {
    const old = this.move(id)

    this.change([old.from_wallet_id, old.to_wallet_id], () => {
      this.db.prepare('DELETE FROM moves WHERE id = ?').run(id)
      this.logMove('move-deleted', old.from_wallet_id, old.to_wallet_id, old)
    })
  }

  private logMove(
    kind: 'move-added' | 'move-edited' | 'move-deleted',
    from: number,
    to: number,
    { day, sats }: { day: string; sats: number },
  ) {
    log(this.db, { kind, to: this.name(to), day, sats }, from)
  }

  settings(): Settings {
    const row = this.db
      .prepare(
        'SELECT fiat, msat, idle_minutes, electrum, electrum_tls, electrum_fingerprint FROM settings',
      )
      .get() as {
      fiat: number
      msat: number
      idle_minutes: number
      electrum: string
      electrum_tls: number
      electrum_fingerprint: string
    }

    return {
      fiat: !!row.fiat,
      msat: !!row.msat,
      idleMinutes: row.idle_minutes,
      electrum: {
        address: row.electrum,
        tls: !!row.electrum_tls,
        fingerprint: row.electrum_fingerprint,
      },
      currencies: this.db
        .prepare(
          'SELECT code FROM currencies WHERE tracked = 1 ORDER BY position',
        )
        .pluck()
        .all() as Currency[],
    }
  }

  saveSettings(settings: Settings) {
    this.db.transaction(() => {
      this.db
        .prepare(
          'UPDATE settings SET fiat = ?, msat = ?, idle_minutes = ?, electrum = ?, electrum_tls = ?, electrum_fingerprint = ?',
        )
        .run(
          Number(settings.fiat),
          Number(settings.msat),
          settings.idleMinutes,
          settings.electrum.address,
          Number(settings.electrum.tls),
          settings.electrum.fingerprint,
        )
      this.db
        .prepare(
          'UPDATE currencies SET tracked = code IN (SELECT value FROM json_each(?))',
        )
        .run(JSON.stringify(settings.currencies))
      log(this.db, { kind: 'settings' })
    })()
  }

  // Checks an import, and writes it only when asked to and nothing is wrong.
  // Sets a transaction's label, or clears it when empty.
  saveLabel(txid: string, label: string) {
    if (label) {
      this.db
        .prepare(
          'INSERT INTO labels (txid, label) VALUES (?, ?) ON CONFLICT DO UPDATE SET label = excluded.label',
        )
        .run(txid, label)
    } else {
      this.db.prepare('DELETE FROM labels WHERE txid = ?').run(txid)
    }
  }

  labels() {
    return this.db
      .prepare('SELECT txid, label FROM labels ORDER BY txid')
      .all() as Label[]
  }

  // Adds or replaces each label, all or none.
  importLabels(labels: readonly Label[]) {
    this.db.transaction(() => {
      for (const { txid, label } of labels) this.saveLabel(txid, label)

      log(this.db, { kind: 'labels-imported', labels: labels.length })
    })()
  }

  importRows(rows: Rows, apply: boolean): ImportPlan {
    try {
      return this.db.transaction(() => {
        const plan = this.insert(rows)

        if (!apply || plan.issues.length) throw new Undo(plan)

        return plan
      })()
    } catch (error) {
      if (error instanceof Undo) return error.plan

      throw error
    }
  }

  ledger() {
    const wallets = this.db
      .prepare(
        `SELECT id, name, type, notes, archived, excluded, notify, watch, node, gap, synced_at, sync_error
         FROM wallets ORDER BY name COLLATE NOCASE, id`,
      )
      .all() as WalletRow[]
    const balances = this.db
      .prepare('SELECT * FROM balances ORDER BY day, created_at, id')
      .all() as BalanceRow[]
    const moves = this.db
      .prepare('SELECT * FROM moves ORDER BY day, created_at, id')
      .all() as MoveRow[]
    const txs = this.db
      .prepare(
        'SELECT chain_txs.*, labels.label FROM chain_txs LEFT JOIN labels USING (txid)',
      )
      .all() as ChainRow[]
    const readings = this.db
      .prepare('SELECT * FROM node_balances ORDER BY day')
      .all() as NodeRow[]
    const names = new Map(wallets.map(({ id, name }) => [id, name]))

    return wallets.map(row => {
      const entries = row.watch
        ? chain(row.id, txs, names)
        : timeline(row.id, balances, moves, names, readings)

      return {
        wallet: {
          id: row.id,
          name: row.name,
          type: row.type,
          notes: row.notes,
          archived: !!row.archived,
          excluded: !!row.excluded,
          notify: !!row.notify,
          sats: entries.at(-1)?.after ?? 0,
          updated: entries.at(-1)?.day ?? null,
          watch: row.watch ? watchInfo(row, row.watch, txs) : null,
          node: row.node ? nodeInfo(row, readings) : null,
        },
        entries,
      }
    })
  }

  // Writes, then rolls back if any of these wallets would go below zero.
  private change(wallets: readonly number[], write: () => unknown) {
    this.db.transaction(() => {
      write()

      for (const { wallet, entries } of this.ledger()) {
        const low = wallets.includes(wallet.id)
          ? entries.find(entry => entry.after < 0)
          : undefined

        if (low) {
          fail(400, 'That would take {wallet} below zero on {day}.', {
            wallet: wallet.name,
            day: low.day,
          })
        }
      }
    })()
  }

  private series(
    timelines: readonly (readonly Entry[])[],
    prices: readonly Price[],
  ): Series {
    const today = toDay(Date.now())
    const { from, sats } = daily(timelines, today)
    const kept = this.db.prepare(
      'SELECT day, price FROM daily_prices WHERE currency = ? AND day >= ?',
    )

    return {
      from,
      sats,
      fiat: prices.map(({ currency, price }) => {
        const closes = new Map(
          (kept.all(currency, from) as { day: string; price: number }[]).map(
            row => [row.day, row.price],
          ),
        )

        return {
          currency,
          prices: sats.map((_, index) => {
            const day = after(from, index)

            return closes.get(day) ?? (day === today ? price : null)
          }),
        }
      }),
    }
  }

  private insert({ wallets, items, issues: found }: Rows): ImportPlan {
    const issues = [...found]
    const ids = new Map<string, number[]>()
    const created: string[] = []

    const watched = new Set<number>()
    const following = new Set<number>()

    for (const { id, name, watch, node } of this.db
      .prepare('SELECT id, name, watch, node FROM wallets')
      .all() as {
      id: number
      name: string
      watch: string | null
      node: string | null
    }[]) {
      ids.set(name.toLowerCase(), [...(ids.get(name.toLowerCase()) ?? []), id])

      if (watch) watched.add(id)
      if (node) following.add(id)
    }

    const existing = new Map<string, number>()
    const count = (key: string) =>
      existing.set(key, (existing.get(key) ?? 0) + 1)
    const take = (key: string) => {
      const left = existing.get(key) ?? 0

      existing.set(key, left - 1)

      return left > 0
    }

    for (const row of this.db
      .prepare('SELECT * FROM balances')
      .all() as BalanceRow[]) {
      count(`balance ${row.wallet_id} ${row.day} ${row.sats}`)
    }

    for (const row of this.db
      .prepare('SELECT * FROM moves')
      .all() as MoveRow[]) {
      count(
        `move ${row.from_wallet_id} ${row.to_wallet_id} ${row.day} ${row.sats} ${row.fee_sats} ${row.fee_from_amount}`,
      )
    }

    const addWallet = this.db.prepare(
      `INSERT INTO wallets (name, type, notes, archived, excluded, notify)
       VALUES (@name, @type, @notes, @archived, @excluded, @notify)`,
    )

    for (const [key, wallet] of wallets) {
      if (!ids.has(key)) {
        ids.set(key, [
          Number(
            addWallet.run(walletParams({ ...wallet, notify: true }))
              .lastInsertRowid,
          ),
        ])
        created.push(wallet.name)
      }
    }

    const id = (key: string, line: number) => {
      const [only = null, ...more] = ids.get(key) ?? []

      const name = { wallet: wallets.get(key)?.name ?? key }

      if (more.length) {
        issues.push(
          issue(
            'Two wallets are called {wallet}. Rename one first.',
            name,
            line,
          ),
        )
      } else if (only !== null && watched.has(only)) {
        issues.push(
          issue(
            '{wallet} is watch-only, so its history comes from the chain.',
            name,
            line,
          ),
        )
      } else if (only !== null && following.has(only)) {
        issues.push(issue(FOLLOWS, name, line))
      }

      return more.length ||
        (only !== null && (watched.has(only) || following.has(only)))
        ? null
        : only
    }
    const halves = items.filter(
      (item): item is MoveItem => item.kind === 'move',
    )
    const same = (move: MoveItem) =>
      `${move.from} ${move.to} ${move.day} ${move.sats} ${move.fee} ${move.feeFromAmount}`
    const outs = Map.groupBy(
      halves.filter(item => item.half === 'out'),
      same,
    )
    const paired = new Set<Item>()

    for (const half of halves.filter(item => item.half === 'in')) {
      const out = outs
        .get(same(half))
        ?.find(
          other =>
            !paired.has(other) &&
            (!other.added || !half.added || other.added === half.added),
        )

      if (out) {
        paired.add(out)
        paired.add(half)
      }
    }

    const addBalance = this.db.prepare(
      `INSERT INTO balances (wallet_id, day, sats, note, created_at)
       VALUES (?, ?, ?, ?, coalesce(?, strftime('%Y-%m-%dT%H:%M:%fZ')))`,
    )
    const addMove = this.db.prepare(
      `INSERT INTO moves (from_wallet_id, to_wallet_id, day, sats, fee_sats, fee_from_amount, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, coalesce(?, strftime('%Y-%m-%dT%H:%M:%fZ')))`,
    )
    let balances = 0
    let moves = 0
    let skipped = 0

    for (const item of items) {
      if (item.kind === 'balance') {
        const wallet = id(item.wallet, item.line)

        if (wallet === null) continue

        if (take(`balance ${wallet} ${item.day} ${item.sats}`)) {
          skipped++
        } else {
          addBalance.run(wallet, item.day, item.sats, item.note, item.added)
          balances++
        }
      } else if (item.half === 'out' || !paired.has(item)) {
        const from = id(item.from, item.line)
        const to = id(item.to, item.line)
        const flag = Number(item.feeFromAmount)

        if (from === null || to === null) continue

        if (
          take(
            `move ${from} ${to} ${item.day} ${item.sats} ${item.fee} ${flag}`,
          )
        ) {
          skipped++
        } else {
          addMove.run(
            from,
            to,
            item.day,
            item.sats,
            item.fee,
            flag,
            item.note,
            item.added,
          )
          moves++
        }
      }
    }

    const low = issues.length
      ? undefined
      : this.ledger()
          .map(({ wallet, entries }) => ({
            wallet,
            entry: entries.find(entry => entry.after < 0),
          }))
          .find(({ entry }) => entry)

    if (low?.entry) {
      issues.push(
        issue('That would take {wallet} below zero on {day}.', {
          wallet: low.wallet.name,
          day: low.entry.day,
        }),
      )
    }

    return { wallets: created, balances, moves, skipped, issues }
  }

  private byHand(wallets: readonly number[]) {
    const other = this.db
      .prepare(
        `SELECT name, watch IS NOT NULL AS watched FROM wallets
         WHERE (watch IS NOT NULL OR node IS NOT NULL) AND id IN (SELECT value FROM json_each(?))`,
      )
      .get(JSON.stringify(wallets)) as
      { name: string; watched: number } | undefined

    if (other) {
      fail(
        400,
        other.watched
          ? '{wallet} is watch-only, so its history comes from the chain.'
          : FOLLOWS,
        { wallet: other.name },
      )
    }
  }

  private nodeFree() {
    const following = this.db
      .prepare("SELECT name FROM wallets WHERE node = 'lnd'")
      .pluck()
      .get() as string | undefined

    if (following) {
      fail(409, '{wallet} already follows your LND node.', {
        wallet: following,
      })
    }
  }

  private insertBalance(wallet: number, balance: BalanceFields) {
    this.db
      .prepare(
        'INSERT INTO balances (wallet_id, day, sats, note) VALUES (@wallet, @day, @sats, @note)',
      )
      .run({ wallet, ...balance })
  }

  private name(id: number): string {
    return (
      (this.db
        .prepare('SELECT name FROM wallets WHERE id = ?')
        .pluck()
        .get(id) as string | undefined) ?? fail(404, 'Not found')
    )
  }

  private balance(id: number): BalanceRow {
    return (
      (this.db.prepare('SELECT * FROM balances WHERE id = ?').get(id) as
        BalanceRow | undefined) ?? fail(404, 'Not found')
    )
  }

  private move(id: number): MoveRow {
    return (
      (this.db.prepare('SELECT * FROM moves WHERE id = ?').get(id) as
        MoveRow | undefined) ?? fail(404, 'Not found')
    )
  }
}
