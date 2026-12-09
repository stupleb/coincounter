import assert from 'node:assert/strict'
import { test } from 'node:test'
import { signedIn, startSession } from '../src/auth.ts'
import { open } from '../src/db.ts'

test('a session ends after the idle minutes without a request, and each request renews it', () => {
  const db = open(':memory:')
  const token = startSession(db)
  const idle = (minutes: number) =>
    db.prepare('UPDATE settings SET idle_minutes = ?').run(minutes)
  const lastSeen = (ago: string) =>
    db
      .prepare(
        "UPDATE sessions SET seen_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?)",
      )
      .run(ago)

  lastSeen('-20 minutes')
  assert.equal(signedIn(db, token), true)

  idle(15)
  lastSeen('-14 minutes')
  assert.equal(signedIn(db, token), true)
  assert.equal(signedIn(db, token), true)

  lastSeen('-16 minutes')
  assert.equal(signedIn(db, token), false)

  idle(30)
  assert.equal(signedIn(db, token), true)
  assert.equal(signedIn(db, undefined), false)
})
