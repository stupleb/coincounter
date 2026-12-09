import { server } from './app.ts'
import { Password } from './auth.ts'
import { Watcher } from './chain.ts'
import { dataPath, openData } from './db.ts'
import { hostPort, serverAt } from './electrum.ts'
import { PriceHistory } from './history.ts'
import { NodeWatcher } from './lnd.ts'
import { PriceFeed } from './prices.ts'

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

const db = openData()
const feed = new PriceFeed(db)
const history = new PriceHistory(db)
const watcher = new Watcher(db, () => void history.record(), electrum)
const nodes = new NodeWatcher(db, () => void history.record(), lnd)

feed.start()
history.start()
watcher.start()
nodes.start()
server(
  db,
  new Password(dataPath('password')),
  feed,
  history,
  watcher,
  nodes,
  browser,
).listen(port, host, () =>
  console.log(`CoinCounter listening on http://${host}:${port}`),
)
