import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ledgerCsv } from '../src/csv.ts'
import { open } from '../src/db.ts'
import { readCsv } from '../src/import.ts'
import { Store } from '../src/store.ts'

const wallet = (name: string, type = 'hardware' as const) => ({
  name,
  type,
  notes: '',
  archived: false,
  excluded: false,
  notify: true,
  balance: null,
  watch: null,
  node: false,
})

// Two wallets moving bitcoin between them, entries on one day in both orders, and the awkward text.
function sample() {
  const store = new Store(open(':memory:'))
  const hot = store.addWallet({
    ...wallet('Hot wallet', 'hardware'),
    notes: 'Phone, "old"',
  })
  const cold = store.addWallet(wallet('=Cold'))

  store.addWallet({ ...wallet('Empty'), archived: true, excluded: true })
  store.addBalance(hot, { day: '2026-01-01', sats: 50_000_000, note: '' })
  store.addBalance(cold, {
    day: '2026-01-01',
    sats: 1,
    note: '-1, with a comma',
  })
  store.addMove({
    from: hot,
    to: cold,
    day: '2026-02-01',
    sats: 10_000_000,
    fee: 2_000,
    feeFromAmount: false,
    note: 'Saving',
  })
  store.addBalance(hot, { day: '2026-02-01', sats: 45_000_000, note: '' })
  store.addMove({
    from: cold,
    to: hot,
    day: '2026-02-01',
    sats: 5_000_000,
    fee: 1_000,
    feeFromAmount: true,
    note: '',
  })

  return store
}

const counts = (store: Store) =>
  store
    .ledger()
    .map(
      ({ wallet, entries }) =>
        `${wallet.name} ${entries.length} ${wallet.sats}`,
    )

test('an export imports back into an empty CoinCounter unchanged', () => {
  const csv = ledgerCsv(sample().ledger())
  const store = new Store(open(':memory:'))

  assert.deepEqual(store.importRows(readCsv(csv), true), {
    wallets: ['=Cold', 'Empty', 'Hot wallet'],
    balances: 3,
    moves: 2,
    skipped: 0,
    issues: [],
  })
  assert.equal(ledgerCsv(store.ledger()), csv)
})

test('importing the same file again adds nothing', () => {
  const store = sample()
  const before = ledgerCsv(store.ledger())

  assert.deepEqual(store.importRows(readCsv(before), true), {
    wallets: [],
    balances: 0,
    moves: 0,
    skipped: 5,
    issues: [],
  })
  assert.equal(ledgerCsv(store.ledger()), before)
})

test('a check writes nothing', () => {
  const store = new Store(open(':memory:'))
  const plan = store.importRows(
    readCsv('date,wallet,amount\n2026-01-01,Savings,0.5\n'),
    false,
  )

  assert.deepEqual(plan, {
    wallets: ['Savings'],
    balances: 1,
    moves: 0,
    skipped: 0,
    issues: [],
  })
  assert.deepEqual(store.ledger(), [])
})

test('a hand-made sheet needs only date, wallet and amount', () => {
  const store = new Store(open(':memory:'))

  store.importRows(
    readCsv(
      '﻿Date;Wallet;Amount;Note\r\n' +
        '2025-03-01;Savings;0,5;"First; then more"\r\n' +
        '\r\n' +
        '2025-04-01;savings;0,75;\r\n' +
        '2025-04-01;Phone;0.01;\r\n',
    ),
    true,
  )

  assert.deepEqual(counts(store), ['Phone 1 1000000', 'Savings 2 75000000'])
  assert.equal(store.ledger()[1]?.wallet.type, 'other')
  const [first] = store.ledger()[1]?.entries ?? []

  assert.equal(first?.kind === 'balance' && first.note, 'First; then more')
})

test('a lone move_out row is a whole move, to a wallet it adds', () => {
  const store = new Store(open(':memory:'))
  const plan = store.importRows(
    readCsv(
      'date,wallet,entry,amount,fee,fee_from_amount,other_wallet\n' +
        '2025-01-01,Exchange,balance,1,,,\n' +
        '2025-01-02,Exchange,move_out,0.4,0.0001,true,Vault\n',
    ),
    true,
  )

  assert.deepEqual(plan.wallets, ['Exchange', 'Vault'])
  assert.deepEqual(counts(store), ['Exchange 2 60000000', 'Vault 1 39990000'])
})

test('each problem names its line, and nothing is written', () => {
  const store = new Store(open(':memory:'))
  const plan = store.importRows(
    readCsv(
      'date,wallet,wallet_type,entry,amount,fee,fee_from_amount,other_wallet\n' +
        '2025-02-30,A,,,1,,,\n' +
        '2025-01-01,A,,,1.123456789,,,\n' +
        '2025-01-01,B,paper,,1,,,\n' +
        '2025-01-01,,,,1,,,\n' +
        '2025-01-01,A,,deposit,1,,,\n' +
        '2025-01-01,A,,move_out,1,,,\n' +
        '2025-01-01,A,,move_out,1,,,a\n' +
        '2025-01-01,A,,move_out,1,1,true,C\n' +
        '2025-01-01,A,,move_out,0,,maybe,C\n',
    ),
    true,
  )

  assert.deepEqual(plan.issues, [
    {
      line: 2,
      error:
        'The date must be a real day between 2009-01-03 and today, written YYYY-MM-DD.',
    },
    {
      line: 3,
      error: 'The amount must be bitcoin with up to 8 decimals, such as 0.5.',
    },
    {
      line: 4,
      error: 'The wallet type must be one of {types}.',
      params: {
        types:
          'hardware, mobile, desktop, exchange, lightning, multisig, other',
      },
    },
    { line: 5, error: 'The wallet name is missing.' },
    { line: 6, error: 'The entry must be balance, move_out or move_in.' },
    { line: 7, error: 'A move needs the other wallet.' },
    { line: 8, error: 'A move needs two different wallets.' },
    {
      line: 9,
      error: 'A fee taken from the amount must be less than the amount.',
    },
    {
      line: 10,
      error: '{column} must be true or false.',
      params: { column: 'fee_from_amount' },
    },
    { line: 10, error: 'A move needs an amount above zero.' },
  ])
  assert.deepEqual(store.ledger(), [])
})

test('a file that would take a wallet below zero is refused whole', () => {
  const store = new Store(open(':memory:'))
  const plan = store.importRows(
    readCsv(
      'date,wallet,entry,amount,other_wallet\n' +
        '2025-01-01,A,balance,1,\n' +
        '2025-01-02,A,move_out,2,B\n',
    ),
    true,
  )

  assert.deepEqual(plan.issues, [
    {
      error: 'That would take {wallet} below zero on {day}.',
      params: { wallet: 'A', day: '2025-01-02' },
    },
  ])
  assert.deepEqual(store.ledger(), [])
})

test('a broken file says what is wrong with it', () => {
  const issues = (csv: string) => readCsv(csv).issues

  assert.deepEqual(issues(''), [{ error: 'The file is empty.' }])
  assert.deepEqual(issues('date,amount\n2025-01-01,1\n'), [
    {
      line: 1,
      error: 'The file needs a {column} column.',
      params: { column: 'wallet' },
    },
  ])
  assert.deepEqual(issues('date,wallet,amount\n2025-01-01,"A,1\n'), [
    { line: 2, error: 'A quoted field is never closed.' },
  ])
})

test('the template in the app imports cleanly', () => {
  const plan = new Store(open(':memory:')).importRows(
    readCsv(
      readFileSync(
        new URL('../../web/public/coincounter-template.csv', import.meta.url),
        'utf8',
      ),
    ),
    false,
  )

  assert.deepEqual(plan.issues, [])
  assert.ok(plan.balances && plan.moves)
})

test('rows of a watch-only wallet: tx rows are skipped, others refused', () => {
  const store = new Store(open(':memory:'))

  store.addWallet({
    ...wallet('Vault'),
    watch: {
      key: 'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs',
      script: 'wpkh',
      gap: 20,
    },
  })

  assert.deepEqual(
    store.importRows(
      readCsv(
        'date,wallet,entry,amount,txid\n' +
          '2025-01-01,Vault,tx,1,' +
          'ab'.repeat(32) +
          '\n' +
          '2025-01-02,Vault,balance,2,\n',
      ),
      false,
    ).issues,
    [
      {
        line: 3,
        error: '{wallet} is watch-only, so its history comes from the chain.',
        params: { wallet: 'Vault' },
      },
    ],
  )
})
