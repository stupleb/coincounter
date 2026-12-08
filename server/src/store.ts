import type {
  BalanceFields,
  Coverage,
  Currency,
  DailyPrice,
  Entry,
  MoveFields,
  NewWallet,
  Price,
  Series,
  Settings,
  Summary,
  WalletFields,
  WalletPage,
  WalletType,
} from '../../shared/api.ts'
import { after, toDay } from '../../shared/days.ts'
import type { Db } from './db.ts'
import { daily, timeline, type BalanceRow, type MoveRow } from './ledger.ts'
import { fail } from './problem.ts'

interface WalletRow {
  readonly id: number
  readonly name: string
  readonly type: WalletType
  readonly notes: string
  readonly archived: number
  readonly excluded: number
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

export class Store {
  private readonly db: Db

  constructor(db: Db) {
    this.db = db
  }

  summary(): Summary {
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

  page(id: number): WalletPage {
    const { wallet, entries } =
      this.ledger().find(({ wallet }) => wallet.id === id) ??
      fail(404, 'Not found')
    const prices = this.prices()

    return {
      wallet,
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
    return this.db.transaction(() => {
      const id = Number(
        this.db
          .prepare(
            `INSERT INTO wallets (name, type, notes, archived, excluded)
             VALUES (@name, @type, @notes, @archived, @excluded)`,
          )
          .run(walletParams(wallet)).lastInsertRowid,
      )

      if (wallet.balance) this.insertBalance(id, wallet.balance)

      return id
    })()
  }

  saveWallet(id: number, wallet: WalletFields) {
    const { changes } = this.db
      .prepare(
        `UPDATE wallets
         SET name = @name, type = @type, notes = @notes, archived = @archived, excluded = @excluded
         WHERE id = @id`,
      )
      .run({ id, ...walletParams(wallet) })

    if (!changes) fail(404, 'Not found')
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

    this.db.prepare('DELETE FROM wallets WHERE id = ?').run(id)
  }

  addBalance(wallet: number, balance: BalanceFields) {
    this.name(wallet)
    this.change([wallet], () => this.insertBalance(wallet, balance))
  }

  saveBalance(id: number, balance: BalanceFields) {
    this.change([this.balance(id).wallet_id], () =>
      this.db
        .prepare(
          'UPDATE balances SET day = @day, sats = @sats, note = @note WHERE id = @id',
        )
        .run({ id, ...balance }),
    )
  }

  deleteBalance(id: number) {
    this.change([this.balance(id).wallet_id], () =>
      this.db.prepare('DELETE FROM balances WHERE id = ?').run(id),
    )
  }

  addMove(move: MoveFields) {
    this.name(move.from)
    this.name(move.to)
    this.change([move.from, move.to], () =>
      this.db
        .prepare(
          `INSERT INTO moves (from_wallet_id, to_wallet_id, day, sats, fee_sats, fee_from_amount, note)
           VALUES (@from, @to, @day, @sats, @fee, @feeFromAmount, @note)`,
        )
        .run(moveParams(move)),
    )
  }

  saveMove(id: number, move: MoveFields) {
    const old = this.move(id)

    this.name(move.from)
    this.name(move.to)
    this.change(
      [old.from_wallet_id, old.to_wallet_id, move.from, move.to],
      () =>
        this.db
          .prepare(
            `UPDATE moves
             SET from_wallet_id = @from, to_wallet_id = @to, day = @day, sats = @sats,
                 fee_sats = @fee, fee_from_amount = @feeFromAmount, note = @note
             WHERE id = @id`,
          )
          .run({ id, ...moveParams(move) }),
    )
  }

  deleteMove(id: number) {
    const { from_wallet_id, to_wallet_id } = this.move(id)

    this.change([from_wallet_id, to_wallet_id], () =>
      this.db.prepare('DELETE FROM moves WHERE id = ?').run(id),
    )
  }

  settings(): Settings {
    return {
      fiat: !!this.db.prepare('SELECT fiat FROM settings').pluck().get(),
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
      this.db.prepare('UPDATE settings SET fiat = ?').run(Number(settings.fiat))
      this.db
        .prepare(
          'UPDATE currencies SET tracked = code IN (SELECT value FROM json_each(?))',
        )
        .run(JSON.stringify(settings.currencies))
    })()
  }

  ledger() {
    const wallets = this.db
      .prepare(
        `SELECT id, name, type, notes, archived, excluded
         FROM wallets ORDER BY name COLLATE NOCASE, id`,
      )
      .all() as WalletRow[]
    const balances = this.db
      .prepare('SELECT * FROM balances ORDER BY day, created_at, id')
      .all() as BalanceRow[]
    const moves = this.db
      .prepare('SELECT * FROM moves ORDER BY day, created_at, id')
      .all() as MoveRow[]
    const names = new Map(wallets.map(({ id, name }) => [id, name]))

    return wallets.map(row => {
      const entries = timeline(row.id, balances, moves, names)

      return {
        wallet: {
          id: row.id,
          name: row.name,
          type: row.type,
          notes: row.notes,
          archived: !!row.archived,
          excluded: !!row.excluded,
          sats: entries.at(-1)?.after ?? 0,
          updated: entries.at(-1)?.day ?? null,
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
