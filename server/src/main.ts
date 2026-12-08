import { server } from './app.ts'
import { openData } from './db.ts'
import { PriceHistory } from './history.ts'
import { PriceFeed } from './prices.ts'

const env = process.env
const port = Number(env['PORT'] ?? 4311)
const host = env['HOST'] ?? '127.0.0.1'
const browser =
  env['NODE_ENV'] === 'production'
    ? (env['STATIC_DIR'] ?? 'dist/web/browser')
    : null
const db = openData()
const feed = new PriceFeed(db)
const history = new PriceHistory(db)

feed.start()
history.start()
server(db, feed, history, browser).listen(port, host, () =>
  console.log(`CoinCounter listening on http://${host}:${port}`),
)
