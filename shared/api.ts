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
}

export interface MoveEntry extends MoveFields, Change {
  readonly kind: 'move'
  readonly id: number
  readonly other: { readonly id: number; readonly name: string }
}

export type Entry = BalanceEntry | MoveEntry

export interface Summary {
  readonly total: number
  readonly wallets: readonly Wallet[]
}

export interface WalletPage {
  readonly wallet: Wallet
  readonly entries: readonly Entry[]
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
