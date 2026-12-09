import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Currency } from '../../shared/api.ts'
import { open } from '../src/db.ts'
import { median, PriceFeed, type Source } from '../src/prices.ts'
import { Store } from '../src/store.ts'

const exchange = (
  name: string,
  currencies: Currency[],
  answer: () => Partial<Record<Currency, number>>,
  asked: string[] = [],
): Source => ({
  name,
  currencies,
  quote: async requested => {
    asked.push(`${name}:${requested.join(',')}`)

    return answer()
  },
})

const down = () => {
  throw new Error('down')
}

test('the median of the exchanges that answered', () => {
  assert.equal(median([3, 1, 2]), 2)
  assert.equal(median([4, 1, 3, 2]), 2.5)
})

test('a refresh asks only the exchanges that quote a tracked currency', async t => {
  t.mock.method(console, 'warn', () => {})

  const db = open(':memory:')
  const asked: string[] = []

  await new PriceFeed(db, [
    exchange('A', ['USD', 'EUR'], () => ({ USD: 100, EUR: 90 }), asked),
    exchange('B', ['USD'], () => ({ USD: 110 }), asked),
    exchange('C', ['USD'], () => ({ USD: 400 }), asked),
    exchange('D', ['USD'], down, asked),
    exchange('E', ['JPY'], () => ({ JPY: 15_000_000 }), asked),
  ]).refresh()

  assert.deepEqual(asked.sort(), ['A:USD', 'B:USD', 'C:USD', 'D:USD'])
  assert.deepEqual(
    new Store(db).prices().map(({ currency, price, sources }) => ({
      currency,
      price,
      sources,
    })),
    [{ currency: 'USD', price: 110, sources: ['A', 'B', 'C'] }],
  )
})

test('with fiat off, nothing is asked and no price is shown', async () => {
  const db = open(':memory:')
  const store = new Store(db)
  const asked: string[] = []
  const feed = new PriceFeed(db, [
    exchange('A', ['USD', 'EUR'], () => ({ USD: 100, EUR: 90 }), asked),
  ])

  await feed.refresh()
  store.saveSettings({
    fiat: true,
    msat: false,
    idleMinutes: 0,
    currencies: ['EUR'],
    electrum: { address: '', tls: true, fingerprint: '' },
  })
  await feed.refresh()

  assert.deepEqual(
    store.prices().map(price => price.currency),
    ['EUR'],
  )

  store.saveSettings({
    fiat: false,
    msat: false,
    idleMinutes: 0,
    currencies: ['EUR'],
    electrum: { address: '', tls: true, fingerprint: '' },
  })
  await feed.refresh()

  assert.deepEqual(asked, ['A:USD', 'A:EUR'])
  assert.deepEqual(store.prices(), [])
})

test('a currency no exchange answers for keeps its last price', async t => {
  t.mock.method(console, 'warn', () => {})

  const db = open(':memory:')
  let answer: () => Partial<Record<Currency, number>> = () => ({ USD: 100 })
  const feed = new PriceFeed(db, [exchange('A', ['USD'], () => answer())])

  await feed.refresh()

  const before = new Store(db).prices()

  answer = down
  await feed.refresh()

  assert.deepEqual(new Store(db).prices(), before)
})
