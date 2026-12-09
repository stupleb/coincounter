import express, { type Request } from 'express'
import {
  CURRENCIES,
  MAX_SATS,
  NAME_LENGTH,
  NOTE_LENGTH,
  WALLET_TYPES,
  WATCH_SCRIPTS,
  type BalanceFields,
  type ElectrumCheck,
  type ElectrumSettings,
  type LndConnection,
  type MoveFields,
  type Session,
  type SettingsPage,
  type WalletFields,
  type WatchFields,
  type WatchPreview,
} from '../../shared/api.ts'
import {
  COOKIE,
  endSession,
  SESSION_DAYS,
  sessionToken,
  signedIn,
  startSession,
  type Password,
} from './auth.ts'
import type { Watcher } from './chain.ts'
import { ledgerCsv } from './csv.ts'
import type { Db } from './db.ts'
import type { PriceHistory } from './history.ts'
import { readCsv } from './import.ts'
import type { NodeWatcher } from './lnd.ts'
import type { PriceFeed } from './prices.ts'
import { fail } from './problem.ts'
import { feeFits, isDay } from './rules.ts'
import { Electrum, serverAt } from './electrum.ts'
import { output, readWatch } from './watch.ts'
import { Store } from './store.ts'

type Body = Readonly<Record<string, unknown>>

const LOCKOUT_MS = 15 * 60_000

const invalid = () => fail(400, 'Check the form and try again.')

const record = (value: unknown): Body =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Body)
    : invalid()

const text = (value: unknown, max: number) =>
  typeof value === 'string' && value.trim().length <= max
    ? value.trim()
    : invalid()

const flag = (value: unknown) =>
  typeof value === 'boolean' ? value : invalid()

const whole = (value: unknown, min: number, max: number) =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= min &&
  value <= max
    ? value
    : invalid()

const day = (value: unknown) =>
  typeof value === 'string' && isDay(value) ? value : invalid()

const wallet = (body: Body): WalletFields => ({
  name: text(body['name'], NAME_LENGTH) || invalid(),
  type: WALLET_TYPES.find(type => type === body['type']) ?? invalid(),
  notes: text(body['notes'], NOTE_LENGTH),
  archived: flag(body['archived']),
  excluded: flag(body['excluded']),
})

const balance = (body: Body): BalanceFields => ({
  day: day(body['day']),
  sats: whole(body['sats'], 0, MAX_SATS),
  note: text(body['note'], NOTE_LENGTH),
})

const move = (body: Body): MoveFields => {
  const fields = {
    from: whole(body['from'], 1, Number.MAX_SAFE_INTEGER),
    to: whole(body['to'], 1, Number.MAX_SAFE_INTEGER),
    day: day(body['day']),
    sats: whole(body['sats'], 1, MAX_SATS),
    fee: whole(body['fee'], 0, MAX_SATS),
    feeFromAmount: flag(body['feeFromAmount']),
    note: text(body['note'], NOTE_LENGTH),
  }

  return fields.from !== fields.to &&
    feeFits(fields.sats, fields.fee, fields.feeFromAmount)
    ? fields
    : invalid()
}

const watching = (body: Body): WatchFields => ({
  key: text(body['key'], 2000),
  script: WATCH_SCRIPTS.find(script => script === body['script']) ?? invalid(),
  gap: whole(body['gap'], 1, 1000),
})

const electrum = (body: Body): ElectrumSettings => {
  const settings = {
    address: text(body['address'], 300),
    tls: flag(body['tls']),
    fingerprint: text(body['fingerprint'] ?? '', 200),
  }

  if (settings.address && !serverAt(settings)) {
    fail(400, 'Enter the server as host:port, such as fulcrum.local:50002.')
  }

  return settings
}

const lnd = (body: Body): LndConnection => ({
  address: text(body['address'], 300),
  macaroon: text(body['macaroon'], 10_000),
  cert: text(body['cert'] ?? '', 20_000),
})

const id = (request: Request) =>
  whole(Number(request.params['id']), 1, Number.MAX_SAFE_INTEGER)

const body = (request: Request) => record(request.body ?? {})

export function api(
  db: Db,
  password: Password,
  feed: PriceFeed,
  history: PriceHistory,
  watcher: Watcher,
  nodes: NodeWatcher,
) {
  const store = new Store(db)
  const router = express.Router()
  let failures: number[] = []

  router.get('/session', (request, response) => {
    response.json({
      configured: password.configured,
      authenticated: signedIn(db, sessionToken(request)),
    } satisfies Session)
  })

  router.post('/login', async (request, response) => {
    if (!password.configured) fail(503, 'No password is set yet.')

    failures = failures.filter(time => time > Date.now() - LOCKOUT_MS)

    if (failures.length >= 5) {
      fail(429, 'Too many attempts. Try again in 15 minutes.')
    }

    if (!(await password.check(String(body(request)['password'] ?? '')))) {
      failures.push(Date.now())
      fail(401, 'Wrong password')
    }

    failures = []
    response
      .cookie(COOKIE, startSession(db), {
        httpOnly: true,
        secure: request.secure || request.get('x-forwarded-proto') === 'https',
        sameSite: 'strict',
        path: '/',
        maxAge: SESSION_DAYS * 86_400_000,
      })
      .json({ configured: true, authenticated: true } satisfies Session)
  })

  router.post('/logout', (request, response) => {
    endSession(db, sessionToken(request))
    response.clearCookie(COOKIE, { path: '/' }).json({
      configured: password.configured,
      authenticated: false,
    } satisfies Session)
  })

  router.use((request, _, next) =>
    signedIn(db, sessionToken(request)) ? next() : fail(401, 'Signed out'),
  )

  // A change may reach back to days without a kept price.
  router.use((request, response, next) => {
    if (request.method !== 'GET') {
      response.on('finish', () => {
        if (response.statusCode < 300) void history.record()
      })
    }

    next()
  })

  router.get('/summary', (_, response) => {
    response.json(store.summary())
  })

  router.post('/wallets', (request, response) => {
    const fields = body(request)
    const opening = fields['balance'] ?? null
    const watch = fields['watch'] ? watching(record(fields['watch'])) : null
    const node = flag(fields['node'] ?? false)
    const id = store.addWallet({
      ...wallet(fields),
      balance: opening === null ? null : balance(record(opening)),
      watch,
      node,
    })

    if (watch) void watcher.sync(id)
    if (node) void nodes.sync(id)

    response.status(201).json({ id })
  })

  router.put('/wallets/:id/node', (request, response) => {
    const wallet = id(request)

    store.followNode(wallet)
    void nodes.sync(wallet)
    response.status(204).end()
  })

  router.put('/wallets/:id/watch', (request, response) => {
    const wallet = id(request)

    store.watchWallet(wallet, watching(body(request)))
    void watcher.sync(wallet)
    response.status(204).end()
  })

  router.post('/wallets/:id/sync', async (request, response) => {
    await Promise.all([watcher.sync(id(request)), nodes.sync(id(request))])
    response.status(204).end()
  })

  router.post('/watch/preview', (request, response) => {
    const fields = body(request)
    const watch = readWatch(
      text(fields['key'], 2000),
      WATCH_SCRIPTS.find(script => script === fields['script']) ?? invalid(),
    )

    response.json({
      script: watch.script,
      asked: watch.asked,
      first: output(watch, 0, 0).address,
    } satisfies WatchPreview)
  })

  router.post('/electrum/check', async (request, response) => {
    const client = await Electrum.open(
      serverAt(electrum({ ...body(request), fingerprint: '' })) ?? invalid(),
    )

    try {
      const [{ height }, mainnet] = await Promise.all([
        client.request<{ height: number }>('blockchain.headers.subscribe'),
        client.mainnet(),
      ])

      response.json({
        software: client.software,
        height,
        fingerprint: client.fingerprint,
        mainnet,
      } satisfies ElectrumCheck)
    } finally {
      client.close()
    }
  })

  router.post('/lnd/check', async (_, response) => {
    response.json(await nodes.check())
  })

  router.put('/lnd', async (request, response) => {
    const check = await nodes.save(lnd(body(request)))

    void nodes.sync()
    response.json(check)
  })

  router.delete('/lnd', (_, response) => {
    nodes.remove()
    response.status(204).end()
  })

  router.get('/wallets/:id', (request, response) => {
    response.json(store.page(id(request)))
  })

  router.put('/wallets/:id', (request, response) => {
    store.saveWallet(id(request), wallet(body(request)))
    response.status(204).end()
  })

  router.delete('/wallets/:id', (request, response) => {
    store.deleteWallet(id(request))
    response.status(204).end()
  })

  router.post('/wallets/:id/balances', (request, response) => {
    store.addBalance(id(request), balance(body(request)))
    response.status(201).end()
  })

  router.put('/balances/:id', (request, response) => {
    store.saveBalance(id(request), balance(body(request)))
    response.status(204).end()
  })

  router.delete('/balances/:id', (request, response) => {
    store.deleteBalance(id(request))
    response.status(204).end()
  })

  router.post('/moves', (request, response) => {
    store.addMove(move(body(request)))
    response.status(201).end()
  })

  router.put('/moves/:id', (request, response) => {
    store.saveMove(id(request), move(body(request)))
    response.status(204).end()
  })

  router.delete('/moves/:id', (request, response) => {
    store.deleteMove(id(request))
    response.status(204).end()
  })

  router.get('/export.csv', (_, response) => {
    response
      .attachment(`coincounter-${new Date().toISOString().slice(0, 10)}.csv`)
      .send(ledgerCsv(store.ledger()))
  })

  router.post('/import', (request, response) => {
    const apply = request.query['apply'] !== undefined
    const plan = store.importRows(
      readCsv(typeof request.body === 'string' ? request.body : invalid()),
      apply,
    )

    if (apply && plan.issues.length) {
      fail(400, 'The file has problems, so nothing was imported.')
    }

    response.json(plan)
  })

  router.get('/history', (_, response) => {
    response.json(store.coverage())
  })

  router.get('/history/:currency', (request, response) => {
    response.json(
      store.dailyPrices(
        CURRENCIES.find(code => code === request.params['currency']) ??
          fail(404, 'Not found'),
      ),
    )
  })

  router.get('/settings', (_, response) => {
    const settings = store.settings()

    response.json({
      ...settings,
      electrum: watcher.fixed ?? settings.electrum,
      electrumFixed: !!watcher.fixed,
      lnd: nodes.settings(),
      lndFixed: !!nodes.fixed,
    } satisfies SettingsPage)
  })

  router.put('/settings', (request, response) => {
    const fields = body(request)
    const codes = Array.isArray(fields['currencies'])
      ? (fields['currencies'] as unknown[])
      : invalid()

    store.saveSettings({
      fiat: flag(fields['fiat']),
      msat: flag(fields['msat']),
      currencies: CURRENCIES.filter(code => codes.includes(code)),
      electrum: watcher.fixed
        ? store.settings().electrum
        : electrum(record(fields['electrum'])),
    })
    void feed.refresh()
    void watcher.sync()
    response.status(204).end()
  })

  router.use(() => fail(404, 'Not found'))

  return router
}
