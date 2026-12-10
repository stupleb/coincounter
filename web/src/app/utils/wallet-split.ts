import type { Wallet } from '../../../../shared/api'

const COLORS = [1, 2, 3, 4, 5].map(slot => `var(--cc-series-${slot})`)
const OTHER = 'var(--cc-series-other)'

export interface Part {
  readonly name: string | null
  readonly sats: number
  readonly color: string
}

const sum = (wallets: readonly Wallet[]) =>
  wallets.reduce((total, wallet) => total + wallet.sats, 0)

// Colors go by id among the five largest, so a change in rank repaints nothing.
export function walletSplit(wallets: readonly Wallet[]) {
  const held = wallets
    .filter(wallet => !wallet.archived && !wallet.excluded && wallet.sats > 0)
    .sort((a, b) => b.sats - a.sats)
  const top = held.slice(0, COLORS.length)
  const rest = held.slice(COLORS.length)
  const colors = new Map<number, string>([
    ...[...top]
      .sort((a, b) => a.id - b.id)
      .map((wallet, slot) => [wallet.id, COLORS[slot]] as const),
    ...rest.map(wallet => [wallet.id, OTHER] as const),
  ])
  const parts: Part[] = top.map(wallet => ({
    name: wallet.name,
    sats: wallet.sats,
    color: colors.get(wallet.id) ?? OTHER,
  }))

  if (rest.length) {
    parts.push({
      name: rest.length === 1 ? rest[0].name : null,
      sats: sum(rest),
      color: OTHER,
    })
  }

  return { parts, colors, total: sum(held) }
}

export type WalletSplit = ReturnType<typeof walletSplit>
