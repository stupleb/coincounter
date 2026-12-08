import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import type { Summary } from '../../shared/api.ts'
import { server } from '../src/app.ts'
import { hashPassword, setPassword } from '../src/auth.ts'
import { open } from '../src/db.ts'

const db = open(':memory:')
const http = server(db, null).listen(0, '127.0.0.1')

await once(http, 'listening')

const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api`
let cookie = ''

async function call(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const response = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', cookie, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()

  return {
    status: response.status,
    body: text ? JSON.parse(text) : null,
    cookie: response.headers.get('set-cookie'),
  }
}

const wallet = (name: string, sats: number) => ({
  name,
  type: 'hardware',
  notes: '',
  archived: false,
  excluded: false,
  balance: { day: '2026-01-01', sats, note: '' },
})

after(() => {
  http.closeAllConnections()
  http.close()
  db.close()
})

test('signing in', async () => {
  assert.deepEqual((await call('GET', '/session')).body, {
    configured: false,
    authenticated: false,
  })
  assert.equal((await call('POST', '/login', { password: 'x' })).status, 503)

  setPassword(db, await hashPassword('correct horse'))

  assert.equal(
    (await call('POST', '/login', { password: 'wrong' })).status,
    401,
  )
  assert.equal((await call('GET', '/summary')).status, 401)

  const login = await call('POST', '/login', { password: 'correct horse' })

  assert.equal(login.status, 200)
  assert.match(login.cookie ?? '', /coincounter_session=.+; .*HttpOnly/)
  cookie = login.cookie?.split(';')[0] ?? ''
  assert.equal((await call('GET', '/summary')).status, 200)
})

test('wallets, moves and the total', async () => {
  const hot = (await call('POST', '/wallets', wallet('Hot wallet', 50_000_000)))
    .body.id
  const cold = (
    await call('POST', '/wallets', wallet('Cold storage', 120_000_000))
  ).body.id
  const move = {
    from: hot,
    to: cold,
    day: '2026-02-01',
    sats: 10_000_000,
    fee: 2_000,
    feeFromAmount: false,
    note: '',
  }

  assert.equal((await call('POST', '/moves', move)).status, 201)
  assert.equal(
    ((await call('GET', '/summary')).body as Summary).total,
    169_998_000,
  )

  const overdraft = await call('POST', '/moves', { ...move, sats: 50_000_000 })

  assert.equal(overdraft.status, 400)
  assert.deepEqual(overdraft.body, {
    error: 'That would take {wallet} below zero on {day}.',
    params: { wallet: 'Hot wallet', day: '2026-02-01' },
  })
  assert.equal((await call('DELETE', `/wallets/${hot}`)).status, 409)

  await call('PUT', `/wallets/${cold}`, {
    ...wallet('Cold storage', 0),
    excluded: true,
  })

  assert.equal(
    ((await call('GET', '/summary')).body as Summary).total,
    39_998_000,
  )
})

test('refusals', async () => {
  assert.equal(
    (await call('POST', '/wallets', { ...wallet('', 0) })).status,
    400,
  )
  assert.equal(
    (
      await call('POST', '/wallets', wallet('Elsewhere', 1), {
        origin: 'http://evil.example',
      })
    ).status,
    403,
  )
  assert.equal(
    (
      await call('POST', '/wallets', {
        ...wallet('Future', 1),
        balance: { day: '2999-01-01', sats: 1, note: '' },
      })
    ).status,
    400,
  )
  assert.equal((await call('GET', '/wallets/999')).status, 404)
})

test('five wrong passwords lock sign-in', async () => {
  for (let attempt = 0; attempt < 5; attempt++) {
    await call('POST', '/login', { password: 'wrong' })
  }

  assert.equal(
    (await call('POST', '/login', { password: 'correct horse' })).status,
    429,
  )
})
