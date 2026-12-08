import { server } from './app.ts'
import { Password } from './auth.ts'
import { Watcher } from './chain.ts'
import { dataPath, openData } from './db.ts'
import { serverAt } from './electrum.ts'
import { PriceHistory } from './history.ts'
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

if (electrum && !serverAt(electrum)) {
  console.error('ELECTRUM_SERVER must be host:port, such as 10.0.3.1:50001.')
  process.exit(1)
}

const db = openData()
const feed = new PriceFeed(db)
const history = new PriceHistory(db)
const watcher = new Watcher(db, () => void history.record(), electrum)

feed.start()
history.start()
watcher.start()
server(
  db,
  new Password(dataPath('password')),
  feed,
  history,
  watcher,
  browser,
).listen(port, host, () =>
  console.log(`CoinCounter listening on http://${host}:${port}`),
)
