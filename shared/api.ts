export const WALLET_TYPES = [
  'hardware',
  'mobile',
  'desktop',
  'exchange',
  'lightning',
  'multisig',
  'other',
] as const

export const CURRENCIES = [
  'USD',
  'EUR',
  'GBP',
  'CAD',
  'CHF',
  'AUD',
  'JPY',
] as const

export const WATCH_SCRIPTS = ['wpkh', 'tr', 'sh-wpkh', 'pkh'] as const
export const MULTISIG_SCRIPTS = [
  'wsh-multi',
  'sh-wsh-multi',
  'sh-multi',
] as const
export const LANGUAGES = ['en', 'es', 'de', 'pl', 'fr'] as const
export const EXPLORERS = ['mempool', 'bitcoin-ui'] as const
// How each language writes a number, in the shape of Taiga's number format.
export const SEPARATORS = {
  en: { decimalSeparator: '.', thousandSeparator: ',' },
  es: { decimalSeparator: ',', thousandSeparator: '.' },
  de: { decimalSeparator: ',', thousandSeparator: '.' },
  pl: { decimalSeparator: ',', thousandSeparator: '\u00a0' },
  fr: { decimalSeparator: ',', thousandSeparator: '\u202f' },
} as const satisfies Record<
  Language,
  { decimalSeparator: string; thousandSeparator: string }
>
// Where notifications can go, and which events each one can be sent.
export const CHANNELS = ['email', 'ntfy', 'telegram', 'nostr'] as const
export const NOTICES = ['chain', 'node', 'sync', 'weekly', 'monthly'] as const
export const SMTP_SECURITY = ['tls', 'starttls', 'none'] as const
export const GAP_LIMIT = 20
// A watch-only receipt below this many sats may be dust sent to link the wallet's coins.
export const SMALL_DEPOSIT = 1_000

export const MAX_SATS = 2_100_000_000_000_000
export const NAME_LENGTH = 100
export const NOTE_LENGTH = 2000

export type WalletType = (typeof WALLET_TYPES)[number]
export type WatchScript = (typeof WATCH_SCRIPTS)[number]
export type MultisigScript = (typeof MULTISIG_SCRIPTS)[number]
// What a watch-only wallet watches: a single-key script, a multisig one, or one address.
export type WatchKind = WatchScript | MultisigScript | 'addr'
export type Currency = (typeof CURRENCIES)[number]
export type Language = (typeof LANGUAGES)[number]
export type ExplorerName = (typeof EXPLORERS)[number]
export type Channel = (typeof CHANNELS)[number]
export type Notice = (typeof NOTICES)[number]
export type SmtpSecurity = (typeof SMTP_SECURITY)[number]

export interface Session {
  readonly configured: boolean
  readonly authenticated: boolean
  // Minutes without activity before a signed-in browser signs out; 0 for never.
  readonly idleMinutes: number
  readonly fiat: boolean
  // Always empty: a page opened before 0.4.3 reads it until it reloads.
  readonly mempool: readonly []
}

export interface Explorer {
  readonly name: ExplorerName
  readonly urls: readonly string[]
}

export interface WalletFields {
  readonly name: string
  readonly type: WalletType
  readonly notes: string
  readonly archived: boolean
  readonly excluded: boolean
  // Whether its events are sent as notifications.
  readonly notify: boolean
}

export interface Wallet extends WalletFields {
  readonly id: number
  readonly sats: number
  readonly updated: string | null
  readonly watch: WatchInfo | null
  readonly node: NodeInfo | null
}

// A wallet that follows the LND node: its last reading, split between the node's on-chain wallet and its channels.
export interface NodeInfo {
  readonly onchain: number
  readonly lightning: number
  readonly lightningMsat: number
  readonly syncedAt: string | null
  readonly error: ErrorResponse | null
}

export interface WatchFields {
  // Empty when changing only the gap limit of a wallet already watched.
  readonly key: string
  readonly script: WatchScript
  readonly gap: number
}

export interface WatchInfo {
  readonly script: WatchKind
  // How many of the keys sign, and how many there are.
  readonly multisig: {
    readonly threshold: number
    readonly keys: number
  } | null
  readonly gap: number
  readonly first: string
  readonly syncedAt: string | null
  readonly error: ErrorResponse | null
  // The unconfirmed change, in sats.
  readonly pending: number
}

// What a BIP 329 import added, and how many labels of other things it passed over.
export interface LabelsImport {
  readonly labels: number
  readonly other: number
}

export interface WatchPreview {
  readonly script: WatchKind
  // Whether the key leaves the address type to be chosen.
  readonly asked: boolean
  readonly first: string
}

export interface BalanceFields {
  readonly day: string
  readonly sats: number
  readonly note: string
}

export interface NewWallet extends WalletFields {
  readonly balance: BalanceFields | null
  readonly watch: WatchFields | null
  readonly node: boolean
}

export interface MoveFields {
  readonly from: number
  readonly to: number
  readonly day: string
  readonly sats: number
  readonly fee: number
  readonly feeFromAmount: boolean
  readonly note: string
}

export interface Change {
  readonly change: number
  readonly after: number
}

export interface BalanceEntry extends BalanceFields, Change {
  readonly kind: 'balance'
  readonly id: number
  readonly added: string
}

export interface MoveEntry extends MoveFields, Change {
  readonly kind: 'move'
  readonly id: number
  readonly added: string
  readonly other: { readonly id: number; readonly name: string }
}

export interface TxEntry extends Change {
  readonly kind: 'tx'
  readonly txid: string
  readonly day: string
  readonly fee: number
  // The user's label, or empty.
  readonly label: string
  // Another watched wallet on the other side of the transaction.
  readonly other: { readonly id: number; readonly name: string } | null
}

// What the node held at the end of the day.
export interface NodeEntry extends Change {
  readonly kind: 'node'
  readonly day: string
  readonly onchain: number
  readonly lightning: number
  readonly lightningMsat: number
}

export type Entry = BalanceEntry | MoveEntry | TxEntry | NodeEntry

export interface Price {
  readonly currency: Currency
  readonly price: number
  readonly sources: readonly string[]
  readonly fetchedAt: string
}

// How much of the daily record CoinCounter keeps for one currency.
export interface Coverage {
  readonly currency: Currency
  readonly tracked: boolean
  readonly first: string | null
  readonly last: string | null
  readonly days: number
  readonly derived: number
}

export interface DailyPrice {
  readonly day: string
  readonly price: number
  readonly derived: boolean
  readonly exchanges: readonly string[]
}

// Index i of every array is the day `from` + i, through today or the last entry if later.
export interface Series {
  readonly from: string
  readonly sats: readonly number[]
  readonly fiat: readonly {
    readonly currency: Currency
    // The day's kept close, today's live price, or null.
    readonly prices: readonly (number | null)[]
  }[]
}

export interface Summary {
  readonly total: number
  readonly wallets: readonly Wallet[]
  readonly prices: readonly Price[]
  readonly series: Series
  // Whether past prices are still being fetched.
  readonly pricing: boolean
}

export interface WalletPage {
  readonly wallet: Wallet
  // Whether Lightning amounts show their millisats.
  readonly msat: boolean
  readonly entries: readonly Entry[]
  readonly prices: readonly Price[]
  readonly series: Series
  // The user's own block explorer and its addresses, when CoinCounter runs beside one.
  readonly explorer: Explorer | null
}

export interface ElectrumSettings {
  // host:port, or empty for none.
  readonly address: string
  readonly tls: boolean
  // The SHA-256 fingerprint of the certificate to trust.
  readonly fingerprint: string
}

export interface Settings {
  readonly fiat: boolean
  readonly msat: boolean
  // Minutes without activity before a browser is signed out; 0 for never.
  readonly idleMinutes: number
  readonly currencies: readonly Currency[]
  readonly electrum: ElectrumSettings
}

export interface SettingsPage extends Settings {
  // The server came from ELECTRUM_SERVER where CoinCounter runs, so Settings cannot change it.
  readonly electrumFixed: boolean
  readonly lnd: LndSettings
  // The node came from LND_REST_SERVER where CoinCounter runs, so Settings cannot change it.
  readonly lndFixed: boolean
}

export interface LndSettings {
  // host:port of the node's REST interface, or empty for none.
  readonly address: string
  // The SHA-256 fingerprint of the TLS certificate entered with it; empty for none.
  readonly fingerprint: string
}

export interface LndConnection {
  readonly address: string
  // A read-only macaroon in hex.
  readonly macaroon: string
  // The node's TLS certificate in PEM, or empty when it has one from a public authority.
  readonly cert: string
}

export interface LndCheck {
  readonly alias: string
  readonly version: string
  readonly height: number
  readonly synced: boolean
  readonly mainnet: boolean
}

export interface ElectrumCheck {
  readonly software: string
  readonly height: number
  readonly fingerprint: string
  readonly mainnet: boolean
}

// The message is an i18n key of the web app; params fill its {placeholders}.
export interface ErrorResponse {
  readonly error: string
  readonly params?: Readonly<Record<string, string>>
}

// One thing that happened, for the stream and for notifications. Amounts are in sats.
export type ActivityDetail =
  | {
      // A channel opened counts its capacity.
      readonly kind:
        'received' | 'sent' | 'node-received' | 'node-sent' | 'channel-opened'
      readonly txid: string
      readonly sats: number
      readonly confirmed: boolean
    }
  | {
      readonly kind: 'channel-closed'
      readonly txid: string
      readonly confirmed: boolean
    }
  | {
      readonly kind: 'lightning-received' | 'lightning-sent'
      readonly sats: number
    }
  | {
      // The total at the end of the period, and its change over it.
      readonly kind: 'week-summary' | 'month-summary'
      readonly from: string
      readonly to: string
      readonly sats: number
      readonly change: number
      readonly value: {
        readonly currency: Currency
        readonly amount: number
      } | null
      readonly unsynced: readonly string[]
    }
  | { readonly kind: 'sync-failed'; readonly problem: ErrorResponse }
  | {
      readonly kind:
        | 'sync-restored'
        | 'wallet-added'
        | 'wallet-edited'
        | 'wallet-deleted'
        | 'wallet-archived'
        | 'wallet-unarchived'
        | 'wallet-watched'
        | 'wallet-following'
        | 'settings'
        | 'lnd-saved'
        | 'lnd-removed'
    }
  | {
      readonly kind: 'balance-added' | 'balance-edited' | 'balance-deleted'
      readonly day: string
      readonly sats: number
    }
  | {
      readonly kind: 'move-added' | 'move-edited' | 'move-deleted'
      readonly to: string
      readonly day: string
      readonly sats: number
    }
  | { readonly kind: 'imported'; readonly entries: number }
  | { readonly kind: 'labels-imported'; readonly labels: number }
  | {
      readonly kind: 'channel-saved' | 'channel-removed'
      readonly channel: Channel
    }

export type Activity = ActivityDetail & {
  readonly id: number
  readonly at: string
  // The wallet's name when it happened, and its id while it exists.
  readonly wallet: string | null
  readonly walletId: number | null
}

export interface ActivityPage {
  // Newest first.
  readonly activities: readonly Activity[]
  // How many events that can be notifications came after the newest seen.
  readonly unseen: number
  readonly more: boolean
}

export interface Smtp {
  readonly host: string
  readonly port: number
  readonly security: SmtpSecurity
  readonly user: string
  // Empty to keep the one saved.
  readonly password: string
  readonly from: string
}

// Each channel's settings. A secret left empty keeps the one saved.
export interface ChannelConfigs {
  // No mail server: the one set where CoinCounter runs.
  readonly email: { readonly to: string; readonly smtp: Smtp | null }
  readonly ntfy: {
    readonly server: string
    readonly topic: string
    readonly token: string
  }
  readonly telegram: { readonly token: string; readonly chat: string }
  readonly nostr: { readonly to: string; readonly relays: readonly string[] }
}

export interface ChannelFields<C extends Channel = Channel> {
  readonly config: ChannelConfigs[C]
  readonly notices: readonly Notice[]
  readonly language: Language
}

export interface ChannelPage<
  C extends Channel = Channel,
> extends ChannelFields<C> {
  // Whether a secret is saved; the config's secrets are always empty here.
  readonly secret: boolean
  readonly sentAt: string | null
  readonly error: ErrorResponse | null
}

export interface NotificationsPage {
  readonly email: ChannelPage<'email'> | null
  readonly ntfy: ChannelPage<'ntfy'> | null
  readonly telegram: ChannelPage<'telegram'> | null
  readonly nostr: ChannelPage<'nostr'> | null
  // The npub Nostr messages come from.
  readonly nostrSender: string
  // Whether a .onion relay can be reached, through Tor.
  readonly tor: boolean
  // The mail server set where CoinCounter runs, if any.
  readonly smtp: { readonly host: string; readonly from: string } | null
}

// A problem with an import file; line is absent for one about the whole ledger.
export interface ImportIssue {
  readonly line?: number
  readonly error: string
  readonly params?: Readonly<Record<string, string>>
}

export interface ImportPlan {
  readonly wallets: readonly string[]
  readonly balances: number
  readonly moves: number
  readonly skipped: number
  readonly issues: readonly ImportIssue[]
}
