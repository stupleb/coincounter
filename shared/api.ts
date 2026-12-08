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

export const MAX_SATS = 2_100_000_000_000_000
export const NAME_LENGTH = 100
export const NOTE_LENGTH = 2000

export type WalletType = (typeof WALLET_TYPES)[number]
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
}

export interface BalanceFields {
  readonly day: string
  readonly sats: number
  readonly note: string
}

export interface NewWallet extends WalletFields {
  readonly balance: BalanceFields | null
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

export type Entry = BalanceEntry | MoveEntry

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
  readonly entries: readonly Entry[]
  readonly prices: readonly Price[]
  readonly series: Series
}

export interface Settings {
  readonly fiat: boolean
  readonly currencies: readonly Currency[]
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
