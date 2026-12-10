import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { Currency } from '../../shared/api.ts'
import { open, type Db } from '../src/db.ts'
import { ecb, PriceHistory, type History, type Rates } from '../src/history.ts'
import { Store } from '../src/store.ts'

// Midday on Tuesday 2026-12-08, so the last day to keep is Monday 2026-12-07.
const NOW = Date.parse('2026-12-08T12:00:00Z')

type Table = Partial<Record<Currency, Record<string, number>>>

const exchange = (
  name: string,
  currencies: Currency[],
  table: Table,
  asked: string[] = [],
): History => ({
  name,
  currencies,
  closes: async (currency, from, to) => {
    asked.push(`${name} ${currency} ${from}..${to}`)

    return new Map(
      Object.entries(table[currency] ?? {}).filter(
        ([day]) => day >= from && day <= to,
      ),
    )
  },
})

const failing = (name: string, currencies: Currency[]): History => ({
  name,
  currencies,
  closes: async () => {
    throw new Error('down')
  },
})

const noRates: Rates = async () => new Map()

const kept = (db: Db, currency: Currency) =>
  db
    .prepare(
      'SELECT day, price, source, detail FROM daily_prices WHERE currency = ? ORDER BY day',
    )
    .all(currency)

const ALL: Currency[] = ['USD', 'EUR', 'GBP', 'CAD', 'CHF', 'AUD', 'JPY']

const everywhere = (day: string, price: number): Table =>
  Object.fromEntries(ALL.map(currency => [currency, { [day]: price }]))

test('keeps the last finished day in every currency, as the median of the exchanges', async () => {
  const db = open(':memory:')

  await new PriceHistory(
    db,
    [
      exchange('A', ALL, {
        ...everywhere('2026-12-07', 100),
        USD: { '2026-12-07': 100, '2026-12-08': 999 },
      }),
      exchange('B', ['USD'], { USD: { '2026-12-07': 110 } }),
      exchange('C', ['USD'], { USD: { '2026-12-07': 400 } }),
    ],
    noRates,
  ).record(NOW)

  assert.deepEqual(kept(db, 'USD'), [
    {
      day: '2026-12-07',
      price: 110,
      source: 'exchange',
      detail: '["A","B","C"]',
    },
  ])
  assert.equal(db.prepare('SELECT count(*) FROM daily_prices').pluck().get(), 7)
})

test('lists the exchanges in a fixed order, whichever answers first', async () => {
  const db = open(':memory:')
  const late = exchange('A', ['USD'], { USD: { '2026-12-07': 100 } })

  await new PriceHistory(
    db,
    [
      {
        ...late,
        closes: async (...args) => {
          await delay(10)

          return late.closes(...args)
        },
      },
      exchange('B', ['USD'], { USD: { '2026-12-07': 110 } }),
    ],
    noRates,
  ).record(NOW)

  assert.deepEqual(kept(db, 'USD'), [
    { day: '2026-12-07', price: 105, source: 'exchange', detail: '["A","B"]' },
  ])
})

test('fills back to the earliest entry, deriving the days no exchange traded', async () => {
  const db = open(':memory:')
  const rates: Rates = async () =>
    new Map([
      ['2026-12-03', { EUR: 1, USD: 1.25, CAD: 1.5 }],
      ['2026-12-04', { EUR: 1, USD: 1.2, CAD: 1.5 }],
    ])

  new Store(db).addWallet({
    watch: null,
    node: false,
    name: 'Old',
    type: 'other',
    notes: '',
    archived: false,
    excluded: false,
    notify: true,
    balance: { day: '2026-12-03', sats: 1, note: '' },
  })

  await new PriceHistory(
    db,
    [
      exchange('A', ['USD', 'CAD'], {
        USD: {
          '2026-12-03': 100,
          '2026-12-04': 120,
          '2026-12-05': 130,
          '2026-12-06': 140,
          '2026-12-07': 150,
        },
        CAD: { '2026-12-06': 210, '2026-12-07': 220 },
      }),
    ],
    rates,
  ).record(NOW)

  assert.deepEqual(kept(db, 'CAD'), [
    { day: '2026-12-03', price: 120, source: 'derived', detail: 'USD × ECB' },
    { day: '2026-12-04', price: 150, source: 'derived', detail: 'USD × ECB' },
    { day: '2026-12-05', price: 162.5, source: 'derived', detail: 'USD × ECB' },
    { day: '2026-12-06', price: 210, source: 'exchange', detail: '["A"]' },
    { day: '2026-12-07', price: 220, source: 'exchange', detail: '["A"]' },
  ])
})

test('never replaces a kept price, and asks nothing once every day is kept', async () => {
  const db = open(':memory:')
  const asked: string[] = []
  const history = new PriceHistory(
    db,
    [exchange('A', ALL, everywhere('2026-12-07', 100), asked)],
    noRates,
  )

  db.prepare(
    "INSERT INTO daily_prices VALUES ('USD', '2026-12-07', 1, 'exchange', '[\"Z\"]')",
  ).run()
  await history.record(NOW)
  await history.record(NOW)

  assert.deepEqual(kept(db, 'USD'), [
    { day: '2026-12-07', price: 1, source: 'exchange', detail: '["Z"]' },
  ])
  assert.equal(asked.length, 6)
  assert.ok(!asked.some(question => question.startsWith('A USD')))
})

test('a failing exchange leaves its days for the next run rather than deriving them', async t => {
  t.mock.method(console, 'warn', () => {})

  const db = open(':memory:')
  const rates: Rates = async () =>
    new Map([['2026-12-07', { EUR: 1, USD: 1.25, CAD: 1.5 }]])

  await new PriceHistory(
    db,
    [
      exchange('A', ['USD'], { USD: { '2026-12-07': 100 } }),
      failing('B', ['CAD']),
    ],
    rates,
  ).record(NOW)

  assert.equal(kept(db, 'USD').length, 1)
  assert.deepEqual(kept(db, 'CAD'), [])
  assert.equal(kept(db, 'EUR').length, 1)
})

test('with fiat off, nothing is asked', async () => {
  const db = open(':memory:')
  const asked: string[] = []

  new Store(db).saveSettings({
    fiat: false,
    msat: false,
    idleMinutes: 0,
    currencies: ['USD'],
    electrum: { address: '', tls: true, fingerprint: '' },
  })
  await new PriceHistory(
    db,
    [exchange('A', ALL, everywhere('2026-12-07', 100), asked)],
    noRates,
  ).record(NOW)

  assert.deepEqual(asked, [])
})

test('reads the ECB’s rates for the days asked', async t => {
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(
        '<gesmes:Envelope><Cube><Cube time="2026-12-04"><Cube currency="USD" rate="1.2"/><Cube currency="JPY" rate="180.5"/></Cube><Cube time="2026-12-03"><Cube currency="USD" rate="1.25"/></Cube><Cube time="2026-12-02"><Cube currency="USD" rate="1.3"/></Cube></Cube></gesmes:Envelope>',
      ),
  )

  assert.deepEqual(
    await ecb('2026-12-03', '2026-12-04'),
    new Map([
      ['2026-12-04', { EUR: 1, USD: 1.2, JPY: 180.5 }],
      ['2026-12-03', { EUR: 1, USD: 1.25 }],
    ]),
  )
})

test('asks the ECB nothing for days without a USD close', async () => {
  const db = open(':memory:')
  let asked = false

  new Store(db).addWallet({
    watch: null,
    node: false,
    name: 'Old',
    type: 'other',
    notes: '',
    archived: false,
    excluded: false,
    notify: true,
    balance: { day: '2026-12-05', sats: 1, note: '' },
  })
  await new PriceHistory(db, [exchange('A', ['CAD'], {})], async () => {
    asked = true

    return new Map()
  }).record(NOW)

  assert.equal(asked, false)
})

test('says whether a run is under way', async () => {
  const db = open(':memory:')
  const { promise, resolve } = Promise.withResolvers<void>()
  const history = new PriceHistory(
    db,
    [
      {
        name: 'A',
        currencies: ['USD'],
        closes: async () => {
          await promise

          return new Map()
        },
      },
    ],
    noRates,
  )
  const run = history.record(NOW)

  assert.equal(history.filling, true)
  resolve()
  await run
  assert.equal(history.filling, false)
})
