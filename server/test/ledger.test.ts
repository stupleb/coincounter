import assert from 'node:assert/strict'
import { test } from 'node:test'
import { timeline, type BalanceRow, type MoveRow } from '../src/ledger.ts'

const HOT = 1
const COLD = 2
const NAMES = new Map([
  [HOT, 'Hot wallet'],
  [COLD, 'Cold storage'],
])

const balance = (
  id: number,
  wallet: number,
  day: string,
  sats: number,
  created = `${day}T12:00:00.000Z`,
): BalanceRow => ({
  id,
  wallet_id: wallet,
  day,
  sats,
  note: '',
  created_at: created,
})

const move = (sats: number, fee: number, feeFromAmount = false): MoveRow => ({
  id: 1,
  from_wallet_id: HOT,
  to_wallet_id: COLD,
  day: '2026-02-01',
  sats,
  fee_sats: fee,
  fee_from_amount: Number(feeFromAmount),
  note: '',
  created_at: '2026-02-01T12:00:00.000Z',
})

const afters = (wallet: number, balances: BalanceRow[], moves: MoveRow[]) =>
  timeline(wallet, balances, moves, NAMES).map(entry => entry.after)

const OPENING = [
  balance(1, HOT, '2026-01-01', 50_000_000),
  balance(2, COLD, '2026-01-01', 120_000_000),
]

test('a fee on top comes out of the source with the amount', () => {
  const moves = [move(10_000_000, 2_000)]

  assert.deepEqual(afters(HOT, OPENING, moves), [50_000_000, 39_998_000])
  assert.deepEqual(afters(COLD, OPENING, moves), [120_000_000, 130_000_000])
})

test('a fee taken from the amount arrives short', () => {
  const moves = [move(10_000_000, 2_000, true)]

  assert.deepEqual(afters(HOT, OPENING, moves), [50_000_000, 40_000_000])
  assert.deepEqual(afters(COLD, OPENING, moves), [120_000_000, 129_998_000])
})

test('a backdated balance carries through the moves after it', () => {
  const moves = [move(10_000_000, 10_000)]
  const forgotten = balance(
    3,
    HOT,
    '2026-01-15',
    120_000_000,
    '2026-03-01T00:00:00.000Z',
  )

  assert.equal(afters(HOT, OPENING, moves).at(-1), 39_990_000)
  assert.equal(afters(HOT, [...OPENING, forgotten], moves).at(-1), 109_990_000)
})

test('a balance typed after a same-day move replaces its result', () => {
  const later = balance(
    3,
    HOT,
    '2026-02-01',
    45_000_000,
    '2026-02-01T18:00:00.000Z',
  )

  assert.deepEqual(
    afters(HOT, [...OPENING, later], [move(10_000_000, 2_000)]),
    [50_000_000, 39_998_000, 45_000_000],
  )
})

test('each entry records its change and names the other wallet', () => {
  const [, out] = timeline(HOT, OPENING, [move(10_000_000, 2_000)], NAMES)

  assert.equal(out?.change, -10_002_000)
  assert.equal(out?.kind === 'move' && out.other.name, 'Cold storage')
})
