import { readFileSync } from 'node:fs'
import { SMTP_SECURITY, type Explorer } from '../../shared/api.ts'
import { server } from './app.ts'
import { Password } from './auth.ts'
import { Watcher } from './chain.ts'
import { LEVELS, logs } from './logs.ts'
import { dataPath, openData } from './db.ts'
import { hostPort, serverAt } from './electrum.ts'
import { PriceHistory } from './history.ts'
import { NodeWatcher } from './lnd.ts'
import { Notifier } from './notify.ts'
import { PriceFeed } from './prices.ts'
import { Summaries } from './summary.ts'

const env = process.env
const port = Number(env['PORT'] ?? 4311)
const host = env['HOST'] ?? '127.0.0.1'
const browser =
  env['NODE_ENV'] === 'production'
    ? (env['STATIC_DIR'] ?? 'dist/web/browser')
    : null
const electrum = env['ELECTRUM_SERVER']
  ? { address: env['ELECTRUM_SERVER'], tls: false, fingerprint: '' }
  : null

const lnd = env['LND_REST_SERVER']
  ? {
      address: env['LND_REST_SERVER'],
      macaroon: env['LND_MACAROON_FILE'] ?? '',
      cert: env['LND_TLS_CERT_FILE'] ?? '',
    }
  : null

// A JSON array of http or https addresses, or null when it is anything else.
const urls = (name: string) => {
  try {
    const parsed: unknown = JSON.parse(env[name] || '[]')

    return Array.isArray(parsed) &&
      parsed.every(
        url =>
          typeof url === 'string' &&
          ['http:', 'https:'].includes(URL.parse(url)?.protocol ?? ''),
      )
      ? (parsed as string[])
      : null
  } catch {
    return null
  }
}
const mempool = urls('MEMPOOL_URLS')
const bitcoinUi = urls('BITCOIN_UI_URLS')
const socks = env['TOR_SOCKS_SERVER'] || null
const security = SMTP_SECURITY.find(mode => mode === env['SMTP_SECURITY'])
const smtp = env['SMTP_HOST']
  ? {
      host: env['SMTP_HOST'],
      port: Number(env['SMTP_PORT'] ?? 0),
      security: security ?? 'starttls',
      user: env['SMTP_USER'] ?? '',
      password: env['SMTP_PASSWORD'] ?? '',
      from: env['SMTP_FROM'] ?? '',
    }
  : null

if (
  smtp &&
  (!Number.isInteger(smtp.port) ||
    smtp.port < 1 ||
    smtp.port > 65_535 ||
    !smtp.from ||
    (env['SMTP_SECURITY'] && !security))
) {
  console.error(
    'SMTP_HOST needs SMTP_PORT and SMTP_FROM, and SMTP_SECURITY if set must be tls, starttls or none.',
  )
  process.exit(1)
}

if (env['LOG_LEVEL'] && !LEVELS.some(level => level === env['LOG_LEVEL'])) {
  console.error('LOG_LEVEL must be debug, info, warn or error.')
  process.exit(1)
}

if (electrum && !serverAt(electrum)) {
  console.error('ELECTRUM_SERVER must be host:port, such as 10.0.3.1:50001.')
  process.exit(1)
}

if (lnd && (!hostPort(lnd.address) || !lnd.macaroon || !lnd.cert)) {
  console.error(
    'LND_REST_SERVER must be host:port, such as 10.0.3.1:8080, with LND_MACAROON_FILE and LND_TLS_CERT_FILE naming its macaroon and TLS certificate.',
  )
  process.exit(1)
}

if (socks && !hostPort(socks)) {
  console.error('TOR_SOCKS_SERVER must be host:port, such as 10.0.3.1:9050.')
  process.exit(1)
}

for (const [name, found] of [
  ['MEMPOOL_URLS', mempool],
  ['BITCOIN_UI_URLS', bitcoinUi],
] as const) {
  if (!found) {
    console.error(
      `${name} must be a JSON array of http or https addresses, such as ["http://10.0.0.2:4080"].`,
    )
    process.exit(1)
  }
}

if (mempool?.length && bitcoinUi?.length) {
  console.error('Set MEMPOOL_URLS or BITCOIN_UI_URLS, not both.')
  process.exit(1)
}

const explorer: Explorer | null = mempool?.length
  ? { name: 'mempool', urls: mempool }
  : bitcoinUi?.length
    ? { name: 'bitcoin-ui', urls: bitcoinUi }
    : null

const db = openData()
const feed = new PriceFeed(db)
const history = new PriceHistory(db)
const notifier = new Notifier(db, smtp, { socks, tor: dataPath('tor.json') })
const changed = () => {
  void history.record()
  void notifier.deliver()
}
const watcher = new Watcher(db, changed, electrum)
const nodes = new NodeWatcher(db, changed, lnd)

feed.start()
history.start()
watcher.start()
nodes.start()
notifier.start()
new Summaries(db, () => void notifier.deliver()).start()
server(
  db,
  new Password(dataPath('password')),
  feed,
  history,
  watcher,
  nodes,
  notifier,
  browser,
  explorer,
).listen(port, host, () => {
  const { version } = JSON.parse(
    readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
  ) as { version: string }
  const saved = db
    .prepare('SELECT electrum, lnd, fiat FROM settings')
    .get() as { electrum: string; lnd: string; fiat: number }
  const where = (fixed: string | undefined, inSettings: string) =>
    fixed
      ? `${fixed}, set where CoinCounter runs`
      : inSettings
        ? `${inSettings}, from Settings`
        : 'none'

  logs.info(
    `CoinCounter ${version} listening on http://${host}:${port}, log level ${env['LOG_LEVEL'] ?? 'info'}`,
  )
  logs.info(`electrum: ${where(electrum?.address, saved.electrum)}`)
  logs.info(`lnd: ${where(lnd?.address, saved.lnd)}`)
  logs.info(
    `notify: mail server ${smtp ? `${smtp.host}:${smtp.port}, set where CoinCounter runs` : 'from Settings, if any'}`,
  )
  logs.info(`prices: fiat values ${saved.fiat ? 'on' : 'off'}`)
  logs.info(
    `explorer: ${explorer ? `${explorer.name === 'mempool' ? 'Mempool' : 'Start9 Bitcoin UI'}, ${explorer.urls.length} addresses, set where CoinCounter runs` : 'none'}`,
  )
  logs.info(`tor: ${socks ? `${socks}, set where CoinCounter runs` : 'none'}`)
})
