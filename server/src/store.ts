import type {
  BalanceFields,
  Currency,
  MoveFields,
  NewWallet,
  Settings,
  Summary,
  WalletFields,
  WalletPage,
  WalletType,
} from '../../shared/api.ts'
import type { Db } from './db.ts'
import { timeline, type BalanceRow, type MoveRow } from './ledger.ts'
import { fail } from './problem.ts'

interface WalletRow {
  readonly id: number
  readonly name: string
  readonly type: WalletType
  readonly notes: string
  readonly archived: number
  readonly excluded: number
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
    const wallets = this.ledger().map(({ wallet }) => wallet)

    return {
      total: wallets
        .filter(wallet => !wallet.excluded)
        .reduce((total, wallet) => total + wallet.sats, 0),
      wallets,
    }
  }

  page(id: number): WalletPage {
    const { wallet, entries } =
      this.ledger().find(({ wallet }) => wallet.id === id) ??
      fail(404, 'Not found')

    return { wallet, entries: entries.toReversed() }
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

  private ledger() {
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
