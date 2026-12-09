import {
  createHash,
  randomBytes,
  scrypt,
  timingSafeEqual,
  type ScryptOptions,
} from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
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

// The StartOS package watches this file to know whether a password is set.
export class Password {
  private readonly file: string

  constructor(file: string) {
    this.file = file
  }

  get configured() {
    return !!this.hash()
  }

  async check(password: string) {
    const [, N, r, p, salt, hash] = this.hash().split('$')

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
  set(db: Db, hash: string) {
    writeFileSync(`${this.file}.new`, `${hash}\n`, { mode: 0o600 })
    renameSync(`${this.file}.new`, this.file)
    db.prepare('DELETE FROM sessions').run()
  }

  private hash() {
    return existsSync(this.file) ? readFileSync(this.file, 'utf8').trim() : ''
  }
}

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

export const idleMinutes = (db: Db) =>
  db.prepare('SELECT idle_minutes FROM settings').pluck().get() as number

// A session ends after the idle minutes set in Settings without a request; each request renews it.
export function signedIn(db: Db, token: string | undefined) {
  if (!token) return false

  const hash = digest(token)
  const idle = idleMinutes(db)
  const found = db
    .prepare(
      `SELECT 1 FROM sessions WHERE token_hash = @hash AND expires_at > ${NOW}
       AND (@idle = 0 OR coalesce(seen_at, created_at) > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', @since))`,
    )
    .get({ hash, idle, since: `-${idle} minutes` })

  if (found) {
    db.prepare(`UPDATE sessions SET seen_at = ${NOW} WHERE token_hash = ?`).run(
      hash,
    )
  }

  return !!found
}

export function endSession(db: Db, token: string | undefined) {
  if (token) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(digest(token))
  }
}
