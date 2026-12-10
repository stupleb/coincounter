import type { Entry, TxEntry } from '../../shared/api.ts'
import { after } from '../../shared/days.ts'

export interface BalanceRow {
  readonly id: number
  readonly wallet_id: number
  readonly day: string
  readonly sats: number
  readonly note: string
  readonly created_at: string
}

export interface MoveRow {
  readonly id: number
  readonly from_wallet_id: number
  readonly to_wallet_id: number
  readonly day: string
  readonly sats: number
  readonly fee_sats: number
  readonly fee_from_amount: number
  readonly note: string
  readonly created_at: string
}

export interface NodeRow {
  readonly wallet_id: number
  readonly day: string
  readonly onchain: number
  readonly lightning_msat: number
}

// The node's reading closes its day, after anything entered by hand.
const added = (row: BalanceRow | MoveRow | NodeRow) =>
  'created_at' in row ? row.created_at : '~'

export const sent = (move: MoveRow) =>
  move.sats + (move.fee_from_amount ? 0 : move.fee_sats)

export const received = (move: MoveRow) =>
  move.sats - (move.fee_from_amount ? move.fee_sats : 0)

// A wallet's entries, oldest first. Rows on the same day keep the order they were added in.
export function timeline(
  wallet: number,
  balances: readonly BalanceRow[],
  moves: readonly MoveRow[],
  names: ReadonlyMap<number, string>,
  readings: readonly NodeRow[] = [],
): Entry[] {
  let balance = 0

  return [
    ...balances.filter(row => row.wallet_id === wallet),
    ...moves.filter(row =>
      [row.from_wallet_id, row.to_wallet_id].includes(wallet),
    ),
    ...readings.filter(row => row.wallet_id === wallet),
  ]
    .sort(
      (a, b) => a.day.localeCompare(b.day) || added(a).localeCompare(added(b)),
    )
    .map((row): Entry => {
      const before = balance

      if ('onchain' in row) {
        const lightning = Math.floor(row.lightning_msat / 1000)

        balance = row.onchain + lightning

        return {
          kind: 'node',
          day: row.day,
          onchain: row.onchain,
          lightning,
          lightningMsat: row.lightning_msat,
          change: balance - before,
          after: balance,
        }
      }

      if ('wallet_id' in row) {
        balance = row.sats

        return {
          kind: 'balance',
          id: row.id,
          added: row.created_at,
          day: row.day,
          sats: row.sats,
          note: row.note,
          change: balance - before,
          after: balance,
        }
      }

      const out = row.from_wallet_id === wallet
      const other = out ? row.to_wallet_id : row.from_wallet_id

      balance += out ? -sent(row) : received(row)

      return {
        kind: 'move',
        id: row.id,
        added: row.created_at,
        from: row.from_wallet_id,
        to: row.to_wallet_id,
        day: row.day,
        sats: row.sats,
        fee: row.fee_sats,
        feeFromAmount: !!row.fee_from_amount,
        note: row.note,
        other: { id: other, name: names.get(other) ?? '' },
        change: balance - before,
        after: balance,
      }
    })
}

// What these wallets hold together at the end of each day, from their first entry through today or their last entry.
export function daily(timelines: readonly (readonly Entry[])[], today: string) {
  const changes = new Map<string, number>()

  for (const entries of timelines) {
    let before = 0

    for (const [day, balance] of new Map(
      entries.map(entry => [entry.day, entry.after]),
    )) {
      changes.set(day, (changes.get(day) ?? 0) + balance - before)
      before = balance
    }
  }

  const days = [...changes.keys()].sort()
  const from = days[0] ?? today
  const last = days.at(-1) ?? today
  const sats: number[] = []
  let total = 0

  for (let day = from; day <= today || day <= last; day = after(day, 1)) {
    total += changes.get(day) ?? 0
    sats.push(total)
  }

  return { from, sats }
}

export interface ChainRow {
  readonly wallet_id: number
  readonly txid: string
  readonly height: number
  readonly day: string | null
  readonly change: number
  readonly fee: number
  readonly label?: string | null
}

// A watch-only wallet's confirmed transactions, oldest first; one that another watched wallet is the other side of names it.
export function chain(
  wallet: number,
  rows: readonly ChainRow[],
  names: ReadonlyMap<number, string>,
): TxEntry[] {
  const sides = Map.groupBy(rows, row => row.txid)
  let balance = 0

  return rows
    .filter(
      (row): row is ChainRow & { day: string } =>
        row.wallet_id === wallet && row.day !== null,
    )
    .sort(
      (a, b) =>
        a.day.localeCompare(b.day) ||
        a.height - b.height ||
        a.txid.localeCompare(b.txid),
    )
    .map(row => {
      const other = sides
        .get(row.txid)
        ?.find(
          side =>
            side.wallet_id !== wallet &&
            Math.sign(side.change) === -Math.sign(row.change),
        )

      balance += row.change

      return {
        kind: 'tx',
        txid: row.txid,
        day: row.day,
        change: row.change,
        after: balance,
        fee: row.fee,
        label: row.label ?? '',
        other: other
          ? { id: other.wallet_id, name: names.get(other.wallet_id) ?? '' }
          : null,
      }
    })
}
