import express, { type Request } from 'express'
import {
  CHANNELS,
  CURRENCIES,
  LANGUAGES,
  MAX_SATS,
  NAME_LENGTH,
  NOTE_LENGTH,
  NOTICES,
  SMTP_SECURITY,
  WALLET_TYPES,
  WATCH_SCRIPTS,
  type BalanceFields,
  type Channel,
  type ChannelConfigs,
  type ChannelFields,
  type ElectrumCheck,
  type ElectrumSettings,
  type Explorer,
  type LabelsImport,
  type LndConnection,
  type MoveFields,
  type Session,
  type SettingsPage,
  type Smtp,
  type Summary,
  type WalletFields,
  type WatchFields,
  type WatchPreview,
  type WalletPage,
} from '../../shared/api.ts'
import { activities, log, seen } from './activity.ts'
import {
  COOKIE,
  endSession,
  idleMinutes,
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
import { labelsJsonl, readLabels } from './labels.ts'
import type { NodeWatcher } from './lnd.ts'
import { publicKeyOf } from './nostr.ts'
import type { Notifier } from './notify.ts'
import type { PriceFeed } from './prices.ts'
import { fail, type Message } from './problem.ts'
import { feeFits, isDay } from './rules.ts'
import { Electrum, serverAt } from './electrum.ts'
import { output, readWatch } from './watch.ts'
import { Store } from './store.ts'
import { logs } from './logs.ts'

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
  notify: flag(body['notify'] ?? true),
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

// A TLS server is saved only with the certificate its check found.
const pinned = (body: Body) => {
  const settings = electrum(body)

  return settings.tls && settings.address && !settings.fingerprint
    ? invalid()
    : settings
}

const lnd = (body: Body): LndConnection => ({
  address: text(body['address'], 300),
  macaroon: text(body['macaroon'], 10_000),
  cert: text(body['cert'] ?? '', 20_000),
})

const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/

const email = (value: unknown) => {
  const address = text(value, 254)

  return EMAIL.test(address)
    ? address
    : fail(400, 'Enter an email address, such as you@example.com.')
}

// A password or token: kept as typed, on one line.
const secret = (value: unknown, max: number) =>
  typeof value === 'string' && value.length <= max && !/[\r\n]/.test(value)
    ? value
    : invalid()

// Text of the given form, or a 400 with the message.
const matching = (
  value: unknown,
  max: number,
  pattern: RegExp,
  message: Message,
) => {
  const found = text(value, max)

  return pattern.test(found) ? found : fail(400, message)
}

const smtp = (body: Body): Smtp => ({
  host: matching(
    body['host'],
    253,
    /^[\w.:-]+$/,
    'Enter the mail server as a host name.',
  ),
  port: whole(body['port'], 1, 65_535),
  security: SMTP_SECURITY.find(mode => mode === body['security']) ?? invalid(),
  user: text(body['user'] ?? '', 254),
  password: secret(body['password'] ?? '', 500),
  from: email(body['from']),
})

const ntfy = (body: Body): ChannelConfigs['ntfy'] => {
  const server = text(body['server'], 300)
  const url = URL.parse(server)

  if (
    !url ||
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.search ||
    url.hash
  ) {
    fail(
      400,
      'Enter the ntfy server as a web address, such as https://ntfy.sh.',
    )
  }

  return {
    server,
    topic: matching(
      body['topic'],
      64,
      /^[-\w]{1,64}$/,
      'A topic is up to 64 letters, digits, - or _.',
    ),
    token: secret(body['token'] ?? '', 200),
  }
}

const nostr = (body: Body): ChannelConfigs['nostr'] => {
  const to = text(body['to'], 200)
  const relays = Array.isArray(body['relays'])
    ? [
        ...new Set(
          (body['relays'] as unknown[])
            .map(relay => text(relay, 300))
            .filter(Boolean),
        ),
      ]
    : invalid()

  if (!publicKeyOf(to)) fail(400, 'Enter your npub, such as npub1….')

  if (!relays.length || relays.length > 10) {
    fail(400, 'Enter one to ten relays, such as wss://nos.lol.')
  }

  for (const relay of relays) {
    const url = URL.parse(relay)

    if (
      !url ||
      !['wss:', 'ws:'].includes(url.protocol) ||
      url.username ||
      url.search ||
      url.hash
    ) {
      fail(400, 'Enter each relay as a wss:// or ws:// address.')
    }
  }

  return { to, relays }
}

const telegram = (body: Body): ChannelConfigs['telegram'] => ({
  token: matching(
    body['token'] ?? '',
    130,
    /^(\d{1,20}:[\w-]{20,100})?$/,
    'Enter the token BotFather gave your bot.',
  ),
  chat: matching(
    body['chat'],
    40,
    /^(-?\d{1,20}|@\w{4,32})$/,
    'Enter the chat ID, such as 123456789.',
  ),
})

const channelFields = (kind: Channel, body: Body): ChannelFields => {
  const config = record(body['config'])
  const notices = Array.isArray(body['notices'])
    ? (body['notices'] as unknown[])
    : invalid()

  return {
    config:
      kind === 'email'
        ? {
            to: email(config['to']),
            smtp: config['smtp'] === null ? null : smtp(record(config['smtp'])),
          }
        : kind === 'ntfy'
          ? ntfy(config)
          : kind === 'nostr'
            ? nostr(config)
            : telegram(config),
    notices: NOTICES.filter(notice => notices.includes(notice)),
    language:
      LANGUAGES.find(language => language === body['language']) ?? invalid(),
  }
}

const channel = (request: Request) =>
  CHANNELS.find(kind => kind === request.params['channel']) ??
  fail(404, 'Not found')

const id = (request: Request) =>
  whole(Number(request.params['id']), 1, Number.MAX_SAFE_INTEGER)

const body = (request: Request) => record(request.body ?? {})

const fiatOn = (db: Db) =>
  db.prepare('SELECT fiat FROM settings').pluck().get() === 1

export function api(
  db: Db,
  password: Password,
  feed: PriceFeed,
  history: PriceHistory,
  watcher: Watcher,
  nodes: NodeWatcher,
  notifier: Notifier,
  explorer: Explorer | null = null,
) {
  const store = new Store(db)
  const router = express.Router()
  let failures: number[] = []

  router.get('/session', (request, response) => {
    const authenticated = signedIn(db, sessionToken(request))

    response.json({
      configured: password.configured,
      authenticated,
      idleMinutes: authenticated ? idleMinutes(db) : 0,
      fiat: authenticated && fiatOn(db),
      mempool: [],
    } satisfies Session)
  })

  router.post('/login', async (request, response) => {
    if (!password.configured) fail(503, 'No password is set yet.')

    failures = failures.filter(time => time > Date.now() - LOCKOUT_MS)

    const from =
      request.get('x-forwarded-for')?.split(',').at(-1)?.trim() ?? request.ip

    if (failures.length >= 5) {
      logs.warn(
        `auth: sign-in from ${from} refused, locked after 5 wrong passwords`,
      )
      fail(429, 'Too many attempts. Try again in 15 minutes.')
    }

    // Counted before the slow check, so guesses sent at once share the limit.
    failures.push(Date.now())

    if (!(await password.check(String(body(request)['password'] ?? '')))) {
      logs.warn(
        `auth: wrong password from ${from}, ${failures.length} of 5 in 15 minutes`,
      )
      fail(401, 'Wrong password')
    }

    logs.info(`auth: signed in from ${from}`)
    failures = []
    response
      .cookie(COOKIE, startSession(db), {
        httpOnly: true,
        secure: request.secure || request.get('x-forwarded-proto') === 'https',
        sameSite: 'strict',
        path: '/',
        maxAge: SESSION_DAYS * 86_400_000,
      })
      .json({
        configured: true,
        authenticated: true,
        idleMinutes: idleMinutes(db),
        fiat: fiatOn(db),
        mempool: [],
      } satisfies Session)
  })

  router.post('/logout', (request, response) => {
    endSession(db, sessionToken(request))
    response.clearCookie(COOKIE, { path: '/' }).json({
      configured: password.configured,
      authenticated: false,
      idleMinutes: 0,
      fiat: false,
      mempool: [],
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
    response.json({
      ...store.summary(),
      pricing: history.filling,
    } satisfies Summary)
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
    response.json({
      ...store.page(id(request)),
      explorer,
    } satisfies WalletPage)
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

    if (apply && plan.balances + plan.moves) {
      log(db, { kind: 'imported', entries: plan.balances + plan.moves })
    }

    response.json(plan)
  })

  router.put('/labels/:txid', (request, response) => {
    const txid = String(request.params['txid']).toLowerCase()

    if (!/^[0-9a-f]{64}$/.test(txid)) fail(404, 'Not found')

    store.saveLabel(txid, text(body(request)['label'], NOTE_LENGTH))
    response.status(204).end()
  })

  router.get('/labels.jsonl', (_, response) => {
    response
      .type('application/jsonl')
      .attachment(
        `coincounter-labels-${new Date().toISOString().slice(0, 10)}.jsonl`,
      )
      .send(labelsJsonl(store.labels()))
  })

  router.post('/labels', (request, response) => {
    const { labels, other } = readLabels(
      typeof request.body === 'string' ? request.body : invalid(),
    )

    store.importLabels(labels)
    response.json({ labels: labels.length, other } satisfies LabelsImport)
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
      idleMinutes: whole(fields['idleMinutes'] ?? 0, 0, 1440),
      currencies: CURRENCIES.filter(code => codes.includes(code)),
      electrum: watcher.fixed
        ? store.settings().electrum
        : pinned(record(fields['electrum'])),
    })
    void feed.refresh()
    void watcher.sync()
    response.status(204).end()
  })

  router.get('/activity', (request, response) => {
    const before = request.query['before']

    response.json(
      activities(
        db,
        before === undefined
          ? null
          : whole(Number(before), 1, Number.MAX_SAFE_INTEGER),
      ),
    )
  })

  router.post('/activity/seen', (request, response) => {
    seen(db, whole(body(request)['id'], 0, Number.MAX_SAFE_INTEGER))
    response.status(204).end()
  })

  router.get('/notifications', (_, response) => {
    response.json(notifier.page())
  })

  router.get('/notifications/nostr/key', (_, response) => {
    response.json({ nsec: notifier.nostrSecret() })
  })

  router.put('/notifications/:channel', async (request, response) => {
    const kind = channel(request)

    await notifier.save(kind, channelFields(kind, body(request)))
    response.status(204).end()
  })

  router.delete('/notifications/:channel', (request, response) => {
    notifier.remove(channel(request))
    response.status(204).end()
  })

  router.use(() => fail(404, 'Not found'))

  return router
}
