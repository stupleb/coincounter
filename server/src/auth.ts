import {
  createHash,
  randomBytes,
  scrypt,
  timingSafeEqual,
  type ScryptOptions,
} from 'node:crypto'
import type { Request } from 'express'
import type { Db } from './db.ts'

export const COOKIE = 'coincounter_session'
export const SESSION_DAYS = 30

const COST = { N: 2 ** 15, r: 8, p: 1 }
const MAXMEM = 64 * 1024 * 1024
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ')"

const derive = (
  password: string,
  salt: Buffer,
  length: number,
  options: ScryptOptions,
) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, length, options, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  )

const digest = (token: string) =>
  createHash('sha256').update(token).digest('hex')

export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  const hash = await derive(password, salt, 32, { ...COST, maxmem: MAXMEM })

  return [
    'scrypt',
    COST.N,
    COST.r,
    COST.p,
    salt.toString('base64'),
    hash.toString('base64'),
  ].join('$')
}

export async function checkPassword(db: Db, password: string) {
  const stored = db.prepare('SELECT hash FROM password').pluck().get()
  const [, N, r, p, salt, hash] = String(stored ?? '').split('$')

  if (!salt || !hash) return false

  const expected = Buffer.from(hash, 'base64')
  const given = await derive(
    password,
    Buffer.from(salt, 'base64'),
    expected.length,
    { N: Number(N), r: Number(r), p: Number(p), maxmem: MAXMEM },
  )

  return timingSafeEqual(given, expected)
}

// Replacing the password signs out every session.
export function setPassword(db: Db, hash: string) {
  db.transaction(() => {
    db.prepare(
      `INSERT INTO password (id, hash) VALUES (1, ?)
       ON CONFLICT (id) DO UPDATE SET hash = excluded.hash, updated_at = excluded.updated_at`,
    ).run(hash)
    db.prepare('DELETE FROM sessions').run()
  })()
}

export const configured = (db: Db) =>
  !!db.prepare('SELECT 1 FROM password').get()

export function startSession(db: Db) {
  const token = randomBytes(32).toString('base64url')

  db.prepare(`DELETE FROM sessions WHERE expires_at < ${NOW}`).run()
  db.prepare(
    `INSERT INTO sessions (token_hash, expires_at)
     VALUES (?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+${SESSION_DAYS} days'))`,
  ).run(digest(token))

  return token
}

export const sessionToken = (request: Request) =>
  request
    .get('cookie')
    ?.split(';')
    .map(part => part.trim().split('='))
    .find(([name]) => name === COOKIE)?.[1]

export const signedIn = (db: Db, token: string | undefined) =>
  !!token &&
  !!db
    .prepare(
      `SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ${NOW}`,
    )
    .get(digest(token))

export function endSession(db: Db, token: string | undefined) {
  if (token) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(digest(token))
  }
}
