import type { Currency } from '../../shared/api.ts'
import type { Db } from './db.ts'
import { logs } from './logs.ts'

type Quotes = Partial<Record<Currency, number>>

export interface Source {
  readonly name: string
  readonly currencies: readonly Currency[]
  readonly quote: (currencies: readonly Currency[]) => Promise<Quotes>
}

export const get = async <T>(url: string): Promise<T> => {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) })

  if (!response.ok) throw new Error(`${response.status} from ${url}`)

  return (await response.json()) as T
}

// For APIs that quote one pair per request.
const each = async (
  currencies: readonly Currency[],
  quote: (currency: Currency) => Promise<number>,
): Promise<Quotes> =>
  Object.fromEntries(
    await Promise.all(
      currencies.map(async currency => [currency, await quote(currency)]),
    ),
  )

const KRAKEN: Readonly<Record<string, Currency>> = {
  XXBTZUSD: 'USD',
  XXBTZEUR: 'EUR',
  XXBTZGBP: 'GBP',
  XXBTZCAD: 'CAD',
  XBTCHF: 'CHF',
  XBTAUD: 'AUD',
  XXBTZJPY: 'JPY',
}

// Exchanges that trade bitcoin against each currency directly, with no API key.
export const EXCHANGES: readonly Source[] = [
  {
    name: 'Kraken',
    currencies: ['USD', 'EUR', 'GBP', 'CAD', 'CHF', 'AUD', 'JPY'],
    quote: async currencies => {
      const { result } = await get<{ result: Record<string, { c: [string] }> }>(
        `https://api.kraken.com/0/public/Ticker?pair=${currencies.map(currency => `XBT${currency}`).join(',')}`,
      )

      return Object.fromEntries(
        Object.entries(result).flatMap(([pair, ticker]) =>
          KRAKEN[pair] ? [[KRAKEN[pair], Number(ticker.c[0])]] : [],
        ),
      )
    },
  },
  {
    name: 'Coinbase',
    currencies: ['USD', 'EUR', 'GBP'],
    quote: currencies =>
      each(currencies, async currency =>
        Number(
          (
            await get<{ price: string }>(
              `https://api.exchange.coinbase.com/products/BTC-${currency}/ticker`,
            )
          ).price,
        ),
      ),
  },
  {
    name: 'Bitstamp',
    currencies: ['USD', 'EUR', 'GBP'],
    quote: currencies =>
      each(currencies, async currency =>
        Number(
          (
            await get<{ last: string }>(
              `https://www.bitstamp.net/api/v2/ticker/btc${currency.toLowerCase()}/`,
            )
          ).last,
        ),
      ),
  },
  {
    name: 'Bitfinex',
    currencies: ['USD', 'EUR', 'GBP'],
    quote: async currencies =>
      Object.fromEntries(
        (
          await get<[string, ...number[]][]>(
            `https://api-pub.bitfinex.com/v2/tickers?symbols=${currencies.map(currency => `tBTC${currency}`).join(',')}`,
          )
        ).map(ticker => [ticker[0].slice(4), Number(ticker[7])]),
      ),
  },
  {
    name: 'bitFlyer',
    currencies: ['JPY'],
    quote: async () => ({
      JPY: Number(
        (
          await get<{ ltp: number }>(
            'https://api.bitflyer.com/v1/ticker?product_code=BTC_JPY',
          )
        ).ltp,
      ),
    }),
  },
  {
    name: 'Coincheck',
    currencies: ['JPY'],
    quote: async () => ({
      JPY: Number(
        (await get<{ last: number }>('https://coincheck.com/api/ticker')).last,
      ),
    }),
  },
  {
    name: 'bitbank',
    currencies: ['JPY'],
    quote: async () => ({
      JPY: Number(
        (
          await get<{ data: { last: string } }>(
            'https://public.bitbank.cc/btc_jpy/ticker',
          )
        ).data.last,
      ),
    }),
  },
  {
    name: 'Independent Reserve',
    currencies: ['AUD'],
    quote: async () => ({
      AUD: Number(
        (
          await get<{ LastPrice: number }>(
            'https://api.independentreserve.com/Public/GetMarketSummary?primaryCurrencyCode=xbt&secondaryCurrencyCode=aud',
          )
        ).LastPrice,
      ),
    }),
  },
  {
    name: 'BTC Markets',
    currencies: ['AUD'],
    quote: async () => ({
      AUD: Number(
        (
          await get<{ lastPrice: string }>(
            'https://api.btcmarkets.net/v3/markets/BTC-AUD/ticker',
          )
        ).lastPrice,
      ),
    }),
  },
]

export const median = (values: readonly number[]) => {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)

  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2
}

export class PriceFeed {
  private readonly db: Db
  private readonly sources: readonly Source[]
  private running: Promise<void> | null = null

  constructor(db: Db, sources: readonly Source[] = EXCHANGES) {
    this.db = db
    this.sources = sources
  }

  start(every = 5 * 60_000) {
    void this.refresh()
    setInterval(() => void this.refresh(), every)
  }

  // Asks only the exchanges that quote a tracked currency, and none while fiat is off.
  refresh() {
    this.running ??= this.fetch().finally(() => {
      this.running = null
    })

    return this.running
  }

  private async fetch() {
    const start = performance.now()
    const tracked = this.db
      .prepare(
        'SELECT code FROM currencies, settings WHERE tracked = 1 AND fiat = 1 ORDER BY position',
      )
      .pluck()
      .all() as Currency[]
    const answers = await Promise.all(
      this.sources.map(async source => {
        const currencies = source.currencies.filter(currency =>
          tracked.includes(currency),
        )

        try {
          const quotes = currencies.length ? await source.quote(currencies) : {}

          logs.debug(
            `prices: ${source.name}: ${Object.keys(quotes).length} of ${currencies.length} currencies`,
          )

          return { source: source.name, quotes }
        } catch (error) {
          logs.warn(`prices: ${source.name}: ${String(error)}`)

          return { source: source.name, quotes: {} as Quotes }
        }
      }),
    )
    const save = this.db.prepare(
      `INSERT INTO prices (currency, price, sources, fetched_at)
       VALUES (@currency, @price, @sources, @at)
       ON CONFLICT (currency) DO UPDATE
       SET price = excluded.price, sources = excluded.sources, fetched_at = excluded.fetched_at`,
    )
    const at = new Date().toISOString()
    let priced = 0

    this.db.transaction(() => {
      for (const currency of tracked) {
        const quotes = answers.flatMap(({ source, quotes }) => {
          const price = quotes[currency] ?? NaN

          return price > 0 && Number.isFinite(price) ? [{ source, price }] : []
        })

        if (quotes.length) {
          priced++
          save.run({
            currency,
            price: median(quotes.map(quote => quote.price)),
            sources: JSON.stringify(quotes.map(quote => quote.source)),
            at,
          })
        }
      }
    })()

    if (tracked.length) {
      logs.info(
        `prices: refreshed ${priced} of ${tracked.length} currencies in ${Math.round(performance.now() - start)} ms`,
      )
    }
  }
}
