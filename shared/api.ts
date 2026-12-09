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
export const GAP_LIMIT = 20

export const MAX_SATS = 2_100_000_000_000_000
export const NAME_LENGTH = 100
export const NOTE_LENGTH = 2000

export type WalletType = (typeof WALLET_TYPES)[number]
export type WatchScript = (typeof WATCH_SCRIPTS)[number]
export type Currency = (typeof CURRENCIES)[number]

export interface Session {
  readonly configured: boolean
  readonly authenticated: boolean
}

export interface WalletFields {
  readonly name: string
  readonly type: WalletType
  readonly notes: string
  readonly archived: boolean
  readonly excluded: boolean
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
  readonly script: WatchScript
  readonly gap: number
  readonly first: string
  readonly syncedAt: string | null
  readonly error: ErrorResponse | null
  // The unconfirmed change, in sats.
  readonly pending: number
}

export interface WatchPreview {
  readonly script: WatchScript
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
}

export interface WalletPage {
  readonly wallet: Wallet
  // Whether Lightning amounts show their millisats.
  readonly msat: boolean
  readonly entries: readonly Entry[]
  readonly prices: readonly Price[]
  readonly series: Series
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
