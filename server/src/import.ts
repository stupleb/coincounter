import {
  MAX_SATS,
  NAME_LENGTH,
  NOTE_LENGTH,
  WALLET_TYPES,
  type ImportIssue,
  type WalletType,
} from '../../shared/api.ts'
import type { Message } from './problem.ts'
import { feeFits, isDay } from './rules.ts'

export interface Declared {
  readonly name: string
  readonly type: WalletType
  readonly archived: boolean
  readonly excluded: boolean
  readonly notes: string
}

interface Common {
  readonly line: number
  readonly day: string
  readonly sats: number
  readonly note: string
  readonly added: string | null
}

export interface BalanceItem extends Common {
  readonly kind: 'balance'
  readonly wallet: string
}

export interface MoveItem extends Common {
  readonly kind: 'move'
  readonly half: 'in' | 'out'
  readonly from: string
  readonly to: string
  readonly fee: number
  readonly feeFromAmount: boolean
}

export type Item = BalanceItem | MoveItem

// Wallets are keyed by their name in lower case.
export interface Rows {
  readonly wallets: ReadonlyMap<string, Declared>
  readonly items: readonly Item[]
  readonly issues: readonly ImportIssue[]
}

interface Raw {
  readonly line: number
  readonly fields: readonly string[]
}

const REQUIRED = ['date', 'wallet', 'amount']

// RFC 4180, separated by whichever of comma and semicolon the header uses more.
function parse(text: string) {
  const header = text.slice(0, text.search(/\r|\n|$/))
  const delimiter =
    header.split(';').length > header.split(',').length ? ';' : ','
  const records: Raw[] = []
  let fields: string[] = []
  let field = ''
  let quoted = false
  let line = 1
  let start = 1

  for (let index = 0; index < text.length; index++) {
    const char = text[index]

    if (quoted) {
      if (char !== '"') {
        if (char === '\n') line++
        field += char
      } else if (text[index + 1] === '"') {
        field += '"'
        index++
      } else {
        quoted = false
      }
    } else if (char === '"' && !field) {
      quoted = true
    } else if (char === delimiter) {
      fields.push(field)
      field = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index++
      records.push({ line: start, fields: [...fields, field] })
      fields = []
      field = ''
      start = ++line
    } else {
      field += char
    }
  }

  if (field || fields.length) {
    records.push({ line: start, fields: [...fields, field] })
  }

  return { records, unclosed: quoted ? start : null }
}

// Undoes the apostrophe the export puts before text a spreadsheet would run.
const plain = (value: string) =>
  /^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value

const btc = (value: string) => {
  const [, whole = '', fraction = ''] =
    /^(\d+)(?:[.,](\d{1,8}))?$/.exec(value) ?? []
  const sats = Number(whole) * 1e8 + Number(fraction.padEnd(8, '0'))

  return whole && Number.isSafeInteger(sats) && sats <= MAX_SATS ? sats : null
}

const TRUTH = new Map([
  ['true', true],
  ['yes', true],
  ['1', true],
  ['false', false],
  ['no', false],
  ['0', false],
  ['', false],
])

const moment = (value: string) => {
  const time = Date.parse(value)

  return Number.isNaN(time) ? null : new Date(time).toISOString()
}

export function readCsv(text: string): Rows {
  const { records, unclosed } = parse(text.replace(/^﻿/, ''))
  const [head, ...rows] = records.filter(record =>
    record.fields.some(field => field.trim()),
  )
  const issues: ImportIssue[] = []
  const report = (
    line: number,
    error: Message,
    params?: Readonly<Record<string, string>>,
  ) => issues.push({ line, error, ...(params && { params }) })

  if (unclosed !== null) report(unclosed, 'A quoted field is never closed.')

  if (!head) {
    return {
      wallets: new Map(),
      items: [],
      issues: [...issues, { error: 'The file is empty.' }],
    }
  }

  const columns = new Map(
    head.fields
      .map((name, index) => [name.trim().toLowerCase(), index] as const)
      .reverse(),
  )

  for (const column of REQUIRED.filter(column => !columns.has(column))) {
    report(head.line, 'The file needs a {column} column.', { column })
  }

  const declared = new Map<string, Declared>()
  const mentioned = new Map<string, Declared>()
  const items: Item[] = []

  for (const { line, fields } of issues.length ? [] : rows) {
    const before = issues.length
    const value = (column: string) =>
      (fields[columns.get(column) ?? -1] ?? '').trim()
    const name = (column: string) => {
      const text = plain(value(column))

      if (text.length > NAME_LENGTH) {
        report(line, '{column} is longer than {count} characters.', {
          column,
          count: String(NAME_LENGTH),
        })
      }

      return text
    }
    const note = (column: string) => {
      const text = plain(value(column))

      if (text.length > NOTE_LENGTH) {
        report(line, '{column} is longer than {count} characters.', {
          column,
          count: String(NOTE_LENGTH),
        })
      }

      return text
    }
    const yes = (column: string) => {
      const flag = TRUTH.get(value(column).toLowerCase())

      if (flag === undefined) {
        report(line, '{column} must be true or false.', { column })
      }

      return flag ?? false
    }
    const wallet = name('wallet')
    const key = wallet.toLowerCase()

    if (!wallet) {
      report(line, 'The wallet name is missing.')
      continue
    }

    if (!declared.has(key)) {
      const named = value('wallet_type').toLowerCase() || 'other'
      const type = WALLET_TYPES.find(known => known === named)

      if (!type) {
        report(line, 'The wallet type must be one of {types}.', {
          types: WALLET_TYPES.join(', '),
        })
      }

      declared.set(key, {
        name: wallet,
        type: type ?? 'other',
        archived: yes('wallet_archived'),
        excluded: yes('wallet_excluded'),
        notes: note('wallet_notes'),
      })
    }

    const entry = value('entry').toLowerCase()

    if (entry === 'tx' || (!entry && !value('date') && !value('amount'))) {
      continue
    }

    if (!['', 'balance', 'move_out', 'move_in'].includes(entry)) {
      report(line, 'The entry must be balance, move_out or move_in.')
      continue
    }

    const day = value('date')
    const sats = btc(value('amount'))
    const added = value('added') ? moment(value('added')) : null
    const common = { line, day, sats: sats ?? 0, note: note('note'), added }

    if (!isDay(day)) {
      report(
        line,
        'The date must be a real day between 2009-01-03 and today, written YYYY-MM-DD.',
      )
    }

    if (sats === null) {
      report(
        line,
        'The amount must be bitcoin with up to 8 decimals, such as 0.5.',
      )
    }

    if (value('added') && !added) {
      report(line, 'added must be a date and time, or empty.')
    }

    if (entry === 'move_out' || entry === 'move_in') {
      const other = name('other_wallet')
      const fee = value('fee') ? btc(value('fee')) : 0
      const feeFromAmount = yes('fee_from_amount')

      if (!other) {
        report(line, 'A move needs the other wallet.')
      } else if (other.toLowerCase() === key) {
        report(line, 'A move needs two different wallets.')
      } else if (!mentioned.has(other.toLowerCase())) {
        mentioned.set(other.toLowerCase(), {
          name: other,
          type: 'other',
          archived: false,
          excluded: false,
          notes: '',
        })
      }

      if (fee === null) {
        report(
          line,
          'The fee must be bitcoin with up to 8 decimals, such as 0.0001.',
        )
      }

      if (sats === 0) {
        report(line, 'A move needs an amount above zero.')
      } else if (
        sats !== null &&
        fee !== null &&
        !feeFits(sats, fee, feeFromAmount)
      ) {
        report(
          line,
          feeFromAmount
            ? 'A fee taken from the amount must be less than the amount.'
            : 'The amount must be bitcoin with up to 8 decimals, such as 0.5.',
        )
      }

      if (issues.length === before) {
        const out = entry === 'move_out'

        items.push({
          ...common,
          kind: 'move',
          half: out ? 'out' : 'in',
          from: out ? key : other.toLowerCase(),
          to: out ? other.toLowerCase() : key,
          fee: fee ?? 0,
          feeFromAmount,
        })
      }
    } else if (issues.length === before) {
      items.push({ ...common, kind: 'balance', wallet: key })
    }
  }

  return {
    wallets: new Map([
      ...declared,
      ...[...mentioned].filter(([key]) => !declared.has(key)),
    ]),
    items,
    issues,
  }
}
