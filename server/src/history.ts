import { CURRENCIES, type Currency } from '../../shared/api.ts'
import { after, DAY, toDay } from '../../shared/days.ts'
import type { Db } from './db.ts'
import { get, median } from './prices.ts'
import { logs } from './logs.ts'

const HOUR = 3_600_000

export type Closes = Map<string, number>

export interface History {
  readonly name: string
  readonly currencies: readonly Currency[]
  // Closing prices by UTC day, for the days between from and to that the exchange traded.
  readonly closes: (
    currency: Currency,
    from: string,
    to: string,
  ) => Promise<Closes>
}

// Units of each currency per euro, on the days the ECB fixed a rate.
export type Rates = (
  from: string,
  to: string,
) => Promise<Map<string, Partial<Record<Currency, number>>>>

const toSeconds = (day: string) => Date.parse(`${day}T00:00:00Z`) / 1000

const spans = (from: string, to: string, size: number) => {
  const result: [string, string][] = []

  for (let start = from; start <= to; start = after(start, size)) {
    const end = after(start, size - 1)

    result.push([start, end < to ? end : to])
  }

  return result
}

// A candle without trades is an exchange filling in its chart, not a price.
const traded = (
  closes: Closes,
  day: string,
  close: unknown,
  volume: unknown,
) => {
  if (Number(volume) > 0) closes.set(day, Number(close))
}

export const HISTORIES: readonly History[] = [
  {
    name: 'Kraken',
    currencies: CURRENCIES,
    closes: async (currency, from) => {
      const { result } = await get<{ result: Record<string, unknown> }>(
        `https://api.kraken.com/0/public/OHLC?pair=XBT${currency}&interval=1440&since=${toSeconds(from) - 1}`,
      )
      const closes: Closes = new Map()

      for (const [time, , , , close, , volume] of Object.values(result).find(
        Array.isArray,
      ) as [number, ...string[]][]) {
        traded(closes, toDay(time * 1000), close, volume)
      }

      return closes
    },
  },
  {
    name: 'Coinbase',
    currencies: ['USD', 'EUR', 'GBP'],
    closes: async (currency, from, to) => {
      const closes: Closes = new Map()

      for (const [start, end] of spans(from, to, 300)) {
        const candles = await get<number[][]>(
          `https://api.exchange.coinbase.com/products/BTC-${currency}/candles?granularity=86400&start=${start}T00:00:00Z&end=${end}T00:00:00Z`,
        )

        for (const [time = 0, , , , close, volume] of candles) {
          traded(closes, toDay(time * 1000), close, volume)
        }
      }

      return closes
    },
  },
  {
    name: 'Bitstamp',
    currencies: ['USD', 'EUR', 'GBP'],
    closes: async (currency, from, to) => {
      const closes: Closes = new Map()

      for (const [start, end] of spans(from, to, 1000)) {
        const { data } = await get<{
          data: { ohlc: { timestamp: string; close: string; volume: string }[] }
        }>(
          `https://www.bitstamp.net/api/v2/ohlc/btc${currency.toLowerCase()}/?step=86400&limit=1000&start=${toSeconds(start)}&end=${toSeconds(end)}`,
        )

        for (const { timestamp, close, volume } of data.ohlc) {
          traded(closes, toDay(Number(timestamp) * 1000), close, volume)
        }
      }

      return closes
    },
  },
  {
    name: 'BTC Markets',
    currencies: ['AUD'],
    closes: async (_, from, to) => {
      const closes: Closes = new Map()

      for (const [start, end] of spans(from, to, 365)) {
        const candles = await get<string[][]>(
          `https://api.btcmarkets.net/v3/markets/BTC-AUD/candles?timeWindow=1d&from=${start}T00:00:00.000000Z&to=${end}T00:00:00.000000Z`,
        )

        for (const [time = '', , , , close, volume] of candles) {
          traded(closes, time.slice(0, 10), close, volume)
        }
      }

      return closes
    },
  },
  {
    name: 'bitbank',
    currencies: ['JPY'],
    closes: async (_, from, to) => {
      const closes: Closes = new Map()

      for (
        let year = Number(from.slice(0, 4));
        year <= Number(to.slice(0, 4));
        year++
      ) {
        const { data } = await get<{
          data: { candlestick: { ohlcv: [...string[], number][] }[] }
        }>(`https://public.bitbank.cc/btc_jpy/candlestick/1day/${year}`)

        for (const candle of data.candlestick[0]?.ohlcv ?? []) {
          traded(closes, toDay(Number(candle[5])), candle[3], candle[4])
        }
      }

      return closes
    },
  },
]

export const ecb: Rates = async (from, to) => {
  const response = await fetch(
    `https://data-api.ecb.europa.eu/service/data/EXR/D.${CURRENCIES.filter(code => code !== 'EUR').join('+')}.EUR.SP00.A?startPeriod=${from}&endPeriod=${to}&format=csvdata&detail=dataonly`,
    { signal: AbortSignal.timeout(30_000) },
  )

  if (!response.ok) throw new Error(`${response.status} from the ECB`)

  const [header = '', ...rows] = (await response.text()).trim().split(/\r?\n/)
  const [currency = -1, day = -1, value = -1] = [
    'CURRENCY',
    'TIME_PERIOD',
    'OBS_VALUE',
  ].map(name => header.split(',').indexOf(name))
  const rates = new Map<string, Partial<Record<Currency, number>>>()

  for (const cells of rows.map(row => row.split(','))) {
    rates.set(cells[day] ?? '', {
      ...rates.get(cells[day] ?? ''),
      EUR: 1,
      [cells[currency] as Currency]: Number(cells[value]),
    })
  }

  return rates
}

export class PriceHistory {
  private readonly db: Db
  private readonly histories: readonly History[]
  private readonly rates: Rates
  private running: Promise<void> | null = null

  constructor(
    db: Db,
    histories: readonly History[] = HISTORIES,
    rates: Rates = ecb,
  ) {
    this.db = db
    this.histories = histories
    this.rates = rates
  }

  start(every = HOUR) {
    void this.record()
    setInterval(() => void this.record(), every)
  }

  // Keeps every currency's close for each day from the earliest entry to the last day that ended over an hour ago.
  record(now = Date.now()) {
    const count = () =>
      this.db
        .prepare('SELECT count(*) FROM daily_prices')
        .pluck()
        .get() as number
    const before = count()

    this.running ??= this.fill(now)
      .then(() => {
        const kept = count() - before

        if (kept) logs.info(`price history: kept ${kept} new daily prices`)
      })
      .catch(error => logs.error('price history:', error))
      .finally(() => {
        this.running = null
      })

    return this.running
  }

  private async fill(now: number) {
    if (!this.db.prepare('SELECT fiat FROM settings').pluck().get()) return

    const last = toDay(now - HOUR - DAY)
    const earliest = this.db
      .prepare(
        'SELECT min(day) FROM (SELECT day FROM balances UNION ALL SELECT day FROM moves UNION ALL SELECT day FROM chain_txs)',
      )
      .pluck()
      .get() as string | null
    const first = earliest && earliest < last ? earliest : last
    const kept = new Set(
      this.db
        .prepare(
          'SELECT currency || day FROM daily_prices WHERE day BETWEEN ? AND ?',
        )
        .pluck()
        .all(first, last) as string[],
    )
    const days = spans(first, last, 1).map(([day]) => day)
    const missing = new Map(
      CURRENCIES.map(currency => [
        currency,
        days.filter(day => !kept.has(currency + day)),
      ]),
    )
    const found = new Map(
      CURRENCIES.map(currency => [currency, new Map<string, Closes>()]),
    )
    const failed = new Set<Currency>()

    await Promise.all(
      this.histories.map(async history => {
        for (const currency of history.currencies) {
          const wanted = missing.get(currency) ?? []

          try {
            if (wanted.length) {
              const closes = await history.closes(
                currency,
                wanted[0] ?? first,
                wanted.at(-1) ?? last,
              )

              for (const day of wanted) {
                const close = closes.get(day) ?? NaN

                if (close > 0 && Number.isFinite(close)) {
                  const quotes = found.get(currency)?.get(day) ?? new Map()

                  found.get(currency)?.set(day, quotes.set(history.name, close))
                }
              }
            }
          } catch (error) {
            failed.add(currency)
            logs.warn(
              `price history: ${history.name} ${currency}: ${String(error)}`,
            )
          }
        }
      }),
    )

    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO daily_prices (currency, day, price, source, detail) VALUES (?, ?, ?, ?, ?)',
    )

    this.db.transaction(() => {
      for (const [currency, days] of found) {
        for (const [day, quotes] of days) {
          insert.run(
            currency,
            day,
            median([...quotes.values()]),
            'exchange',
            JSON.stringify(
              this.histories
                .map(({ name }) => name)
                .filter(name => quotes.has(name)),
            ),
          )
        }
      }
    })()

    // A day no exchange traded takes the USD close at that day's ECB rate, unless an exchange that might have it failed.
    const derivable = CURRENCIES.filter(
      currency => currency !== 'USD' && !failed.has(currency),
    ).flatMap(currency =>
      (missing.get(currency) ?? [])
        .filter(day => !found.get(currency)?.has(day))
        .map(day => ({ currency, day })),
    )

    if (!derivable.length) return

    const usd = new Map(
      (
        this.db
          .prepare(
            "SELECT day, price FROM daily_prices WHERE currency = 'USD' AND day BETWEEN ? AND ?",
          )
          .all(first, last) as { day: string; price: number }[]
      ).map(({ day, price }) => [day, price]),
    )
    const needed = derivable.map(({ day }) => day).sort()
    const rates = await this.rates(
      after(needed[0] ?? first, -10),
      needed.at(-1) ?? last,
    )
    const fixed = [...rates.keys()].sort()
    const rateOn = (day: string) =>
      rates.get(fixed.findLast(fix => fix <= day) ?? '')

    this.db.transaction(() => {
      for (const { currency, day } of derivable) {
        const rate = rateOn(day)
        const price = usd.get(day) ?? NaN
        const perDollar = (rate?.[currency] ?? NaN) / (rate?.USD ?? NaN)

        if (price > 0 && perDollar > 0) {
          insert.run(currency, day, price * perDollar, 'derived', 'USD × ECB')
        }
      }
    })()
  }
}
