import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activities } from '../src/activity.ts'
import { open } from '../src/db.ts'
import { message } from '../src/notify.ts'
import { Store } from '../src/store.ts'
import { Summaries } from '../src/summary.ts'

const at = (time: string) => Date.parse(time)

const setup = (notices: readonly string[]) => {
  const db = open(':memory:')
  const store = new Store(db)
  const vault = store.addWallet({
    name: 'Vault',
    type: 'hardware',
    notes: '',
    archived: false,
    excluded: false,
    notify: true,
    balance: { day: '2026-11-20', sats: 100_000_000, note: '' },
    watch: null,
    node: false,
  })

  store.addBalance(vault, { day: '2026-12-02', sats: 150_000_000, note: '' })
  db.prepare("INSERT INTO prices VALUES ('USD', 120000, '[\"A\"]', ?)").run(
    new Date().toISOString(),
  )
  db.prepare(
    "INSERT INTO daily_prices VALUES ('USD', '2026-12-06', 100000, 'exchange', '[\"A\"]')",
  ).run()
  db.prepare(
    `INSERT INTO channels (kind, config, notices, language, handled)
     VALUES ('ntfy', '{"server":"https://ntfy.example","topic":"t","token":""}', ?, 'en', 0)`,
  ).run(JSON.stringify(notices))

  const summaries = () =>
    activities(db, null).activities.filter(({ kind }) =>
      kind.endsWith('-summary'),
    )

  return { db, summaries }
}

test('a weekly summary, once, from three hours after the week ends until a day after', () => {
  const { db, summaries } = setup(['weekly'])
  const runner = new Summaries(db)

  runner.run(at('2026-12-07T02:00:00Z'))
  assert.deepEqual(summaries(), [])

  runner.run(at('2026-12-07T05:00:00Z'))
  runner.run(at('2026-12-07T09:00:00Z'))

  const [summary, ...rest] = summaries()

  assert.deepEqual(rest, [])
  assert.deepEqual(
    summary && {
      kind: summary.kind,
      ...('from' in summary && {
        from: summary.from,
        to: summary.to,
        sats: summary.sats,
        change: summary.change,
        value: summary.value,
        unsynced: summary.unsynced,
      }),
    },
    {
      kind: 'week-summary',
      from: '2026-11-30',
      to: '2026-12-06',
      sats: 150_000_000,
      change: 50_000_000,
      value: { currency: 'USD', amount: 150_000 },
      unsynced: [],
    },
  )
  assert.equal(
    summary && message(summary, 'en'),
    'Week to 2026-12-06: 1.50000000 BTC in all, +0.50000000 BTC over the week. Worth $150,000.00.',
  )

  new Summaries(db).run(at('2026-12-08T05:00:00Z'))
  assert.equal(summaries().length, 1)
})

test('no summary for a period no channel takes', () => {
  const { db, summaries } = setup(['chain'])

  new Summaries(db).run(at('2026-12-07T05:00:00Z'))
  new Summaries(db).run(at('2026-12-01T05:00:00Z'))
  assert.deepEqual(summaries(), [])
})

test('a monthly summary on the 1st, naming a wallet that has stopped syncing', () => {
  const { db, summaries } = setup(['monthly'])

  db.prepare(
    "UPDATE wallets SET failure_reported = 1 WHERE name = 'Vault'",
  ).run()
  new Summaries(db).run(at('2026-12-01T05:00:00Z'))

  const [summary] = summaries()

  assert.equal(
    summary && message(summary, 'es'),
    'Mes hasta el 2026-11-30: 1,00000000 BTC en total, +1,00000000 BTC en el mes. Sin sincronizar: Vault.',
  )
})
