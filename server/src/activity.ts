import type {
  Activity,
  ActivityDetail,
  ActivityPage,
  ErrorResponse,
} from '../../shared/api.ts'
import { NOTICE_OF } from '../../shared/activity.ts'
import type { Db } from './db.ts'

const KEPT = 1000
const PAGE = 50
// How long a wallet's sync fails before that is reported.
export const FAILING_FOR = 10 * 60_000

interface Row {
  readonly id: number
  readonly at: string
  readonly kind: ActivityDetail['kind']
  readonly wallet_id: number | null
  readonly wallet: string | null
  readonly detail: string
}

export const activity = (row: Row): Activity =>
  ({
    ...(JSON.parse(row.detail) as object),
    kind: row.kind,
    id: row.id,
    at: row.at,
    wallet: row.wallet,
    walletId: row.wallet_id,
  }) as Activity

// Records what happened, keeping the newest KEPT.
export function log(
  db: Db,
  detail: ActivityDetail,
  wallet: number | null = null,
) {
  const { kind, ...rest } = detail

  db.prepare(
    `INSERT INTO events (at, kind, wallet_id, wallet, detail)
     VALUES (?, ?, ?, (SELECT name FROM wallets WHERE id = ?), ?)`,
  ).run(new Date().toISOString(), kind, wallet, wallet, JSON.stringify(rest))
  db.prepare(
    'DELETE FROM events WHERE id <= (SELECT max(id) FROM events) - ?',
  ).run(KEPT)
}

export function activities(db: Db, before: number | null): ActivityPage {
  const rows = db
    .prepare(
      'SELECT * FROM events WHERE ? IS NULL OR id < ? ORDER BY id DESC LIMIT ?',
    )
    .all(before, before, PAGE + 1) as Row[]

  return {
    activities: rows.slice(0, PAGE).map(activity),
    unseen: db
      .prepare(
        `SELECT count(*) FROM events WHERE id > (SELECT seen_event FROM settings)
         AND kind IN (SELECT value FROM json_each(?))`,
      )
      .pluck()
      .get(JSON.stringify(Object.keys(NOTICE_OF))) as number,
    more: rows.length > PAGE,
  }
}

export function seen(db: Db, id: number) {
  db.prepare('UPDATE settings SET seen_event = max(seen_event, ?)').run(id)
}

// Keeps a wallet's sync state: a failure is reported once it has lasted FAILING_FOR, and its end once reported.
export function synced(db: Db, wallet: number, problem: ErrorResponse | null) {
  const row = db
    .prepare('SELECT failing_since, failure_reported FROM wallets WHERE id = ?')
    .get(wallet) as
    { failing_since: string | null; failure_reported: number } | undefined

  if (!row) return

  if (!problem) {
    if (row.failure_reported) log(db, { kind: 'sync-restored' }, wallet)

    db.prepare(
      "UPDATE wallets SET synced_at = strftime('%Y-%m-%dT%H:%M:%fZ'), sync_error = NULL, failing_since = NULL, failure_reported = 0 WHERE id = ?",
    ).run(wallet)

    return
  }

  db.prepare(
    'UPDATE wallets SET sync_error = ?, failing_since = coalesce(failing_since, ?) WHERE id = ?',
  ).run(JSON.stringify(problem), new Date().toISOString(), wallet)

  if (
    row.failing_since &&
    !row.failure_reported &&
    Date.now() - Date.parse(row.failing_since) >= FAILING_FOR
  ) {
    log(db, { kind: 'sync-failed', problem }, wallet)
    db.prepare('UPDATE wallets SET failure_reported = 1 WHERE id = ?').run(
      wallet,
    )
  }
}
