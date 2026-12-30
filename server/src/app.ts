import compression from 'compression'
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ErrorResponse, Explorer } from '../../shared/api.ts'
import { api } from './api.ts'
import type { Password } from './auth.ts'
import type { Watcher } from './chain.ts'
import type { Db } from './db.ts'
import type { PriceHistory } from './history.ts'
import type { NodeWatcher } from './lnd.ts'
import type { Notifier } from './notify.ts'
import type { PriceFeed } from './prices.ts'
import { fail, Problem } from './problem.ts'
import { logs } from './logs.ts'

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

// Serves the API, and the built app from `browser` when given.
export function server(
  db: Db,
  password: Password,
  feed: PriceFeed,
  history: PriceHistory,
  watcher: Watcher,
  nodes: NodeWatcher,
  notifier: Notifier,
  browser: string | null,
  explorer: Explorer | null = null,
) {
  const app = express()
  // Tells a page left open that the app was updated under it.
  const build =
    browser &&
    createHash('sha256')
      .update(readFileSync(resolve(browser, 'index.html')))
      .digest('hex')
      .slice(0, 16)

  app.disable('x-powered-by')

  app.use((request, response, next) => {
    const origin = request.get('origin')

    response.set({
      'content-security-policy': CSP,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'x-frame-options': 'DENY',
    })

    if (
      !['GET', 'HEAD'].includes(request.method) &&
      origin &&
      URL.parse(origin)?.host !== request.get('host')
    ) {
      fail(403, 'Not allowed')
    }

    next()
  })

  app.use(
    '/api',
    express.json({ limit: '100kb' }),
    express.text({ type: ['text/csv', 'application/jsonl'], limit: '5mb' }),
    (request, response, next) => {
      const start = performance.now()

      response.set('cache-control', 'no-store')

      if (build) response.set('x-coincounter-build', build)

      response.on('finish', () =>
        logs.debug(
          `http: ${request.method} ${request.originalUrl} ${response.statusCode} in ${Math.round(performance.now() - start)} ms`,
        ),
      )
      next()
    },
    api(db, password, feed, history, watcher, nodes, notifier, explorer),
  )

  if (browser) {
    app.use(
      compression(),
      express.static(browser, {
        index: false,
        setHeaders: (response, path) =>
          response.set(
            'cache-control',
            /-[\w-]{8}\.(js|css)$/.test(path)
              ? 'public, max-age=31536000, immutable'
              : 'no-cache',
          ),
      }),
    )

    app.get('/{*path}', (_, response) => {
      response
        .set('cache-control', 'no-cache')
        .sendFile(resolve(browser, 'index.html'))
    })
  }

  app.use(
    (error: unknown, _: Request, response: Response, __: NextFunction) => {
      const problem =
        error instanceof Problem
          ? error
          : error instanceof Error &&
              'status' in error &&
              typeof error.status === 'number' &&
              error.status < 500
            ? new Problem(error.status, 'Check the form and try again.')
            : new Problem(500, 'Something went wrong.')

      if (problem.status === 500) logs.error(error)

      response.status(problem.status).json({
        error: problem.message,
        params: problem.params,
      } satisfies ErrorResponse)
    },
  )

  return app
}
