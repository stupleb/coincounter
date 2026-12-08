import type { Entry } from '../../shared/api.ts'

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
): Entry[] {
  let balance = 0

  return [
    ...balances.filter(row => row.wallet_id === wallet),
    ...moves.filter(row =>
      [row.from_wallet_id, row.to_wallet_id].includes(wallet),
    ),
  ]
    .sort(
      (a, b) =>
        a.day.localeCompare(b.day) || a.created_at.localeCompare(b.created_at),
    )
    .map((row): Entry => {
      const before = balance

      if ('wallet_id' in row) {
        balance = row.sats

        return {
          kind: 'balance',
          id: row.id,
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
