import { server } from './app.ts'
import { openData } from './db.ts'

const env = process.env
const port = Number(env['PORT'] ?? 4311)
const host = env['HOST'] ?? '127.0.0.1'
const browser =
  env['NODE_ENV'] === 'production'
    ? (env['STATIC_DIR'] ?? 'dist/web/browser')
    : null

server(openData(), browser).listen(port, host, () =>
  console.log(`CoinCounter listening on http://${host}:${port}`),
)
