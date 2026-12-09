import Database from 'better-sqlite3'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { logs } from './logs.ts'

const MIGRATIONS = new URL('../migrations/', import.meta.url)

const DATA_DIR = process.env['DATA_DIR'] ?? 'data'

export type Db = Database.Database

export const dataPath = (name: string) => join(DATA_DIR, name)

export function openData() {
  mkdirSync(DATA_DIR, { recursive: true })

  return open(dataPath('coincounter.db'), name =>
    logs.info(`database: applied ${name}`),
  )
}

// Applies every migration numbered above the database's user_version.
export function open(
  file: string,
  applied: (migration: string) => void = () => {},
): Db {
  const db = new Database(file)
  const version = Number(db.pragma('user_version', { simple: true }))

  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')

  for (const name of readdirSync(MIGRATIONS).sort()) {
    const number = Number.parseInt(name, 10)

    if (number > version) {
      db.transaction(() => {
        db.exec(readFileSync(new URL(name, MIGRATIONS), 'utf8'))
        db.pragma(`user_version = ${number}`)
      })()
      applied(name)
    }
  }

  return db
}
