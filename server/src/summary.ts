import type { ActivityDetail } from '../../shared/api.ts'
import { after, DAY, toDay } from '../../shared/days.ts'
import { log } from './activity.ts'
import type { Db } from './db.ts'
import { logs } from './logs.ts'
import { Store } from './store.ts'

const HOUR = 3_600_000

// A period is summed up from three hours after it ends, once its last day's price is kept, until a day after.
const OPENS = 3 * HOUR

const PERIODS = [
  {
    kind: 'week-summary',
    notice: 'weekly',
    // The Monday-to-Sunday week, in UTC, that ended last.
    last: (today: string) => {
      const monday = after(today, -((new Date(today).getUTCDay() + 6) % 7))

      return { from: after(monday, -7), to: after(monday, -1) }
    },
  },
  {
    kind: 'month-summary',
    notice: 'monthly',
    last: (today: string) => {
      const first = `${today.slice(0, 7)}-01`
      const to = after(first, -1)

      return { from: `${to.slice(0, 7)}-01`, to }
    },
  },
] as const

// Logs a summary of each period that a notification channel takes, once, on the day after the period ends.
export class Summaries {
  private readonly db: Db
  private readonly changed: () => void

  constructor(db: Db, changed: () => void = () => {}) {
    this.db = db
    this.changed = changed
  }

  start(every = 10 * 60_000) {
    this.run()
    setInterval(() => this.run(), every)
  }

  run(now = Date.now()) {
    let logged = false

    for (const { kind, notice, last } of PERIODS) {
      const { from, to } = last(toDay(now))
      const since = now - Date.parse(`${after(to, 1)}T00:00:00Z`)

      if (
        since < OPENS ||
        since >= DAY ||
        !this.wanted(notice) ||
        this.done(kind, to)
      ) {
        continue
      }

      const summary = this.summarize(kind, from, to)

      if (summary) {
        log(this.db, summary)
        logs.info(`summary: ${kind} to ${to}`)
        logged = true
      }
    }

    if (logged) this.changed()
  }

  private wanted(notice: string) {
    return !!this.db
      .prepare(
        'SELECT 1 FROM channels, json_each(channels.notices) WHERE json_each.value = ?',
      )
      .get(notice)
  }

  private done(kind: string, to: string) {
    return !!this.db
      .prepare(
        "SELECT 1 FROM events WHERE kind = ? AND json_extract(detail, '$.to') = ?",
      )
      .get(kind, to)
  }

  private summarize(
    kind: 'week-summary' | 'month-summary',
    from: string,
    to: string,
  ): ActivityDetail | null {
    const { wallets, series } = new Store(this.db).summary()

    if (!wallets.some(wallet => !wallet.excluded)) return null

    const at = (day: string) =>
      (Date.parse(`${day}T00:00:00Z`) -
        Date.parse(`${series.from}T00:00:00Z`)) /
      DAY
    const total = (day: string) =>
      at(day) < 0 ? 0 : (series.sats[at(day)] ?? series.sats.at(-1) ?? 0)
    const sats = total(to)
    const fiat = series.fiat[0]
    const price = fiat?.prices[at(to)]

    return {
      kind,
      from,
      to,
      sats,
      change: sats - total(after(from, -1)),
      value:
        fiat && price
          ? { currency: fiat.currency, amount: (sats / 1e8) * price }
          : null,
      unsynced: (
        this.db
          .prepare(
            'SELECT name FROM wallets WHERE failure_reported = 1 AND archived = 0 ORDER BY name',
          )
          .all() as { name: string }[]
      ).map(({ name }) => name),
    }
  }
}
