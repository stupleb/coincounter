import { writeFileSync } from 'node:fs'
import nodemailer from 'nodemailer'
import { describe, NOTICE_OF } from '../../shared/activity.ts'
import {
  CHANNELS,
  SEPARATORS,
  type ActivityDetail,
  type Channel,
  type ChannelConfigs,
  type ChannelFields,
  type ChannelPage,
  type ErrorResponse,
  type Language,
  type Notice,
  type NotificationsPage,
  type Smtp,
} from '../../shared/api.ts'
import { DAY } from '../../shared/days.ts'
import GERMAN from '../../shared/i18n/de.ts'
import { ENGLISH, type Dictionary, type I18nKey } from '../../shared/i18n/en.ts'
import SPANISH from '../../shared/i18n/es.ts'
import FRENCH from '../../shared/i18n/fr.ts'
import POLISH from '../../shared/i18n/pl.ts'
import { activity, log } from './activity.ts'
import type { Db } from './db.ts'
import {
  isOnion,
  nameSender,
  newKey,
  nsecOf,
  sendNostr,
  senderOf,
} from './nostr.ts'
import { fail, Problem, reason } from './problem.ts'
import { logs } from './logs.ts'

const EVERY = 10_000
const TIMEOUT = 15_000
const BATCH = 20
// After a failed send, a channel waits this long, doubling to an hour.
const RETRY = 30_000

interface ChannelRow {
  readonly kind: Channel
  readonly config: string
  readonly notices: string
  readonly language: Language
  readonly handled: number
  readonly sent_at: string | null
  readonly error: string | null
}

const DICTIONARIES: Partial<Record<Language, Dictionary>> = {
  es: SPANISH,
  de: GERMAN,
  pl: POLISH,
  fr: FRENCH,
}

const say =
  (language: Language) =>
  (key: I18nKey, params: Readonly<Record<string, string | number>> = {}) =>
    (DICTIONARIES[language]?.[ENGLISH[key]] ?? key).replace(
      /\{(\w+)\}/g,
      (match, name: string) => String(params[name] ?? match),
    )

const group = (digits: number, separator: string) =>
  String(digits).replace(/\B(?=(\d{3})+(?!\d))/g, separator)

// Bitcoin to 8 places, as the app shows it in that language.
const btc =
  (language: Language) =>
  (sats: number, signed = false) => {
    const { decimalSeparator, thousandSeparator } = SEPARATORS[language]
    const size = Math.abs(sats)
    const fraction = size % 1e8
    const sign = sats < 0 ? '−' : signed && sats > 0 ? '+' : ''

    return `${sign}${group((size - fraction) / 1e8, thousandSeparator)}${decimalSeparator}${String(fraction).padStart(8, '0')} BTC`
  }

const isKey = (text: string): text is I18nKey => text in ENGLISH

// The message for an event, in the channel's language.
export function message(
  detail: ActivityDetail & { readonly wallet: string | null },
  language: Language,
) {
  const t = say(language)
  const text = describe(
    detail,
    t,
    btc(language),
    (amount, currency) =>
      new Intl.NumberFormat(language, { style: 'currency', currency }).format(
        amount,
      ),
    ({ error, params }) =>
      t(isKey(error) ? error : 'Something went wrong.', params),
  )

  return 'txid' in detail
    ? `${text}\n${t('Transaction {txid}', { txid: detail.txid })}`
    : text
}

// A failed send as a Problem, naming the cause a network error carries.
const unsent = (error: unknown) =>
  error instanceof Problem
    ? error
    : new Problem(502, 'The notification could not be sent: {reason}', {
        reason:
          error instanceof Error
            ? error.cause instanceof Error
              ? error.cause.message
              : error.message
            : String(error),
      })

const response = (problem: Problem): ErrorResponse => ({
  error: problem.message,
  params: problem.params,
})

// Sends notifications to the channels set up in Settings, from the events logged.
export class Notifier {
  private readonly db: Db
  // The mail server set where CoinCounter runs, used when email names none.
  readonly smtp: Smtp | null
  private readonly telegram: string
  // Tor's SOCKS proxy, as host:port, for .onion relays.
  private readonly socks: string | null
  // Where to say whether a .onion relay is in use, for whatever runs CoinCounter.
  private readonly tor: string | null
  private running: Promise<void> | null = null
  private readonly waits = new Map<Channel, { until: number; next: number }>()

  constructor(
    db: Db,
    smtp: Smtp | null = null,
    {
      telegram = 'https://api.telegram.org',
      socks = null,
      tor = null,
    }: { telegram?: string; socks?: string | null; tor?: string | null } = {},
  ) {
    this.db = db
    this.smtp = smtp
    this.telegram = telegram
    this.socks = socks
    this.tor = tor
  }

  start(every = EVERY) {
    this.sayTor()
    setInterval(() => void this.deliver(), every)
  }

  page(): NotificationsPage {
    const page = (kind: Channel) => {
      const row = this.row(kind)

      return row ? this.channelPage(row) : null
    }

    return {
      email: page('email') as ChannelPage<'email'> | null,
      ntfy: page('ntfy') as ChannelPage<'ntfy'> | null,
      telegram: page('telegram') as ChannelPage<'telegram'> | null,
      nostr: page('nostr') as ChannelPage<'nostr'> | null,
      nostrSender: senderOf(this.nostrKey()),
      tor: !!this.socks,
      smtp: this.smtp && { host: this.smtp.host, from: this.smtp.from },
    }
  }

  // Sends a test message with the new settings, and keeps them only if it went.
  async save<C extends Channel>(kind: C, fields: ChannelFields<C>) {
    const saved = this.row(kind)
    const config = withSecret(
      kind,
      fields.config,
      saved ? (JSON.parse(saved.config) as ChannelConfigs[C]) : null,
    )

    if (kind === 'telegram' && !secretOf(kind, config)) {
      fail(400, 'Enter the token BotFather gave your bot.')
    }

    if (
      kind === 'nostr' &&
      !this.socks &&
      (config as ChannelConfigs['nostr']).relays.some(isOnion)
    ) {
      fail(
        400,
        'A .onion relay needs Tor. On StartOS, install and start Tor, then save again.',
      )
    }

    try {
      await this.send(
        kind,
        config,
        say(fields.language)('CoinCounter can send notifications here.'),
      )
    } catch (error) {
      logs.warn(`notify: ${kind}: test message: ${reason(error)}`)

      throw error
    }

    if (kind === 'nostr') {
      void nameSender(
        config as ChannelConfigs['nostr'],
        this.nostrKey(),
        this.socks,
      )
    }

    logs.info(`notify: ${kind}: test message sent, channel saved`)
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO channels (kind, config, notices, language, handled, sent_at)
           VALUES (@kind, @config, @notices, @language, (SELECT coalesce(max(id), 0) FROM events), @now)
           ON CONFLICT DO UPDATE SET config = excluded.config, notices = excluded.notices,
             language = excluded.language, handled = excluded.handled, sent_at = excluded.sent_at, error = NULL`,
        )
        .run({
          kind,
          config: JSON.stringify(config),
          notices: JSON.stringify(fields.notices),
          language: fields.language,
          now: new Date().toISOString(),
        })
      log(this.db, { kind: 'channel-saved', channel: kind })
    })()
    this.waits.delete(kind)
    this.sayTor()
  }

  remove(kind: Channel) {
    this.db.transaction(() => {
      if (
        this.db.prepare('DELETE FROM channels WHERE kind = ?').run(kind).changes
      ) {
        log(this.db, { kind: 'channel-removed', channel: kind })
      }
    })()
    this.waits.delete(kind)
    this.sayTor()
  }

  // The hex secret key Nostr messages come from, made the first time it's asked for.
  private nostrKey() {
    const kept = this.db
      .prepare('SELECT nostr_key FROM settings')
      .pluck()
      .get() as string

    if (kept) return kept

    const key = newKey()

    this.db.prepare('UPDATE settings SET nostr_key = ?').run(key)

    return key
  }

  // The sender's nsec, for whoever wants to read its messages or list it on a relay.
  nostrSecret() {
    logs.info('notify: nostr: sender key shown')

    return nsecOf(this.nostrKey())
  }

  private sayTor() {
    if (!this.tor) return

    const row = this.row('nostr')
    const relays = row
      ? (JSON.parse(row.config) as ChannelConfigs['nostr']).relays
      : []

    writeFileSync(
      this.tor,
      `${JSON.stringify({ onionRelays: relays.some(isOnion) })}\n`,
    )
  }

  // Sends each channel the events it takes since the last it handled, oldest first; waits for a run already going.
  async deliver(): Promise<void> {
    while (this.running) await this.running

    this.running = this.run().finally(() => {
      this.running = null
    })

    return this.running
  }

  private async run() {
    for (const kind of CHANNELS) {
      const row = this.row(kind)
      const wait = this.waits.get(kind)

      if (!row || (wait && Date.now() < wait.until)) continue

      const notices = JSON.parse(row.notices) as Notice[]
      const kinds = Object.entries(NOTICE_OF)
        .filter(([, notice]) => notices.includes(notice))
        .map(([kind]) => kind)
      const events = this.db
        .prepare(
          `SELECT events.*, coalesce(wallets.notify, 1) AS notify FROM events
           LEFT JOIN wallets ON wallets.id = events.wallet_id
           WHERE events.id > ? AND events.kind IN (SELECT value FROM json_each(?))
           ORDER BY events.id LIMIT ?`,
        )
        .all(row.handled, JSON.stringify(kinds), BATCH) as (Parameters<
        typeof activity
      >[0] & { notify: number })[]
      let handled = row.handled

      for (const event of events) {
        // A silenced wallet, or news over a day old after an outage, is passed over.
        if (!event.notify || Date.now() - Date.parse(event.at) >= DAY) {
          logs.debug(
            `notify: ${kind}: passed over event ${event.id}, ${event.notify ? 'over a day old' : 'its wallet is silenced'}`,
          )
        } else {
          try {
            await this.send(
              kind,
              JSON.parse(row.config) as ChannelConfigs[Channel],
              message(activity(event), row.language),
            )
          } catch (error) {
            const pause = wait?.next ?? RETRY

            this.waits.set(kind, {
              until: Date.now() + pause,
              next: Math.min(pause * 2, 3_600_000),
            })
            this.outcome(kind, handled, response(unsent(error)))
            logs.warn(
              `notify: ${kind}: event ${event.id}: ${reason(error)}; trying again in ${pause / 1000} s`,
            )

            break
          }

          this.waits.delete(kind)
          this.outcome(kind, event.id, null)
          logs.info(`notify: ${kind}: sent event ${event.id}, ${event.kind}`)
        }

        handled = event.id
      }

      this.db
        .prepare('UPDATE channels SET handled = max(handled, ?) WHERE kind = ?')
        .run(handled, kind)
    }
  }

  private outcome(kind: Channel, handled: number, error: ErrorResponse | null) {
    this.db
      .prepare(
        `UPDATE channels SET handled = max(handled, @handled), error = @error, sent_at = coalesce(@sent, sent_at)
         WHERE kind = @kind`,
      )
      .run({
        kind,
        handled,
        error: error && JSON.stringify(error),
        sent: error ? null : new Date().toISOString(),
      })
  }

  private row(kind: Channel) {
    return this.db
      .prepare('SELECT * FROM channels WHERE kind = ?')
      .get(kind) as ChannelRow | undefined
  }

  private channelPage(row: ChannelRow): ChannelPage {
    const config = JSON.parse(row.config) as ChannelConfigs[Channel]

    return {
      config: withSecret(row.kind, config, null, ''),
      notices: JSON.parse(row.notices) as Notice[],
      language: row.language,
      secret: !!secretOf(row.kind, config),
      sentAt: row.sent_at,
      error: row.error ? (JSON.parse(row.error) as ErrorResponse) : null,
    }
  }

  private async send(
    kind: Channel,
    config: ChannelConfigs[Channel],
    text: string,
  ) {
    try {
      if (kind === 'email') {
        await this.email(config as ChannelConfigs['email'], text)
      } else if (kind === 'ntfy') {
        await ntfy(config as ChannelConfigs['ntfy'], text)
      } else if (kind === 'nostr') {
        await sendNostr(
          config as ChannelConfigs['nostr'],
          this.nostrKey(),
          text,
          this.socks,
        )
      } else {
        await this.telegramMessage(config as ChannelConfigs['telegram'], text)
      }
    } catch (error) {
      throw unsent(error)
    }
  }

  private async email(config: ChannelConfigs['email'], text: string) {
    const smtp =
      this.smtp ??
      config.smtp ??
      fail(400, 'Enter a mail server, or set one where CoinCounter runs.')

    await nodemailer
      .createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.security === 'tls',
        requireTLS: smtp.security === 'starttls',
        ignoreTLS: smtp.security === 'none',
        auth: smtp.user ? { user: smtp.user, pass: smtp.password } : undefined,
        connectionTimeout: TIMEOUT,
        greetingTimeout: TIMEOUT,
        socketTimeout: TIMEOUT,
      })
      .sendMail({
        from: smtp.from,
        to: config.to,
        subject: text.split('\n')[0]?.replace(/\s+/g, ' '),
        text,
      })
  }

  private async telegramMessage(
    config: ChannelConfigs['telegram'],
    text: string,
  ) {
    const response = await fetch(
      `${this.telegram}/bot${config.token}/sendMessage`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: config.chat, text }),
        signal: AbortSignal.timeout(TIMEOUT),
      },
    )
    const reply = (await response.json().catch(() => null)) as {
      ok?: boolean
      description?: string
    } | null

    if (!reply?.ok) {
      throw new Error(reply?.description ?? `HTTP ${response.status}`)
    }
  }
}

async function ntfy(config: ChannelConfigs['ntfy'], text: string) {
  const response = await fetch(
    `${config.server.replace(/\/+$/, '')}/${config.topic}`,
    {
      method: 'POST',
      headers: {
        Title: 'CoinCounter',
        ...(config.token && { Authorization: `Bearer ${config.token}` }),
      },
      body: text,
      signal: AbortSignal.timeout(TIMEOUT),
    },
  )

  if (!response.ok) throw new Error(`HTTP ${response.status}`)
}

const secretOf = (kind: Channel, config: ChannelConfigs[Channel]) =>
  kind === 'email'
    ? ((config as ChannelConfigs['email']).smtp?.password ?? '')
    : kind === 'nostr'
      ? ''
      : (config as ChannelConfigs['ntfy' | 'telegram']).token

// Where a channel's secret is sent, and how: the ntfy server, or the mail server, its port and security, and the user.
const destination = (kind: Channel, config: ChannelConfigs[Channel]) => {
  if (kind === 'ntfy') {
    return (config as ChannelConfigs['ntfy']).server.replace(/\/+$/, '')
  }

  const smtp =
    kind === 'email' ? (config as ChannelConfigs['email']).smtp : null

  return smtp
    ? JSON.stringify([smtp.host, smtp.port, smtp.security, smtp.user])
    : ''
}

// The config with its secret replaced: by `secret`, or when left empty by the saved one if it goes to the same place.
function withSecret<C extends Channel>(
  kind: C,
  config: ChannelConfigs[C],
  saved: ChannelConfigs[C] | null,
  secret?: string,
): ChannelConfigs[C] {
  const value =
    secret ??
    (secretOf(kind, config) ||
      (saved && destination(kind, saved) === destination(kind, config)
        ? secretOf(kind, saved)
        : ''))

  if (kind === 'email') {
    const email = config as ChannelConfigs['email']

    return (
      email.smtp
        ? { ...email, smtp: { ...email.smtp, password: value } }
        : email
    ) as ChannelConfigs[C]
  }

  return kind === 'nostr' ? config : { ...config, token: value }
}
