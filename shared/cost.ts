export interface CostBasis {
  // In the prices' currency.
  readonly cost: number
  // Per bitcoin held; 0 when none is.
  readonly average: number
  readonly value: number
  readonly gain: number
  readonly realized: number
}

// The average-cost basis of a daily total: each day's rise counts as bought and each fall as sold, at that day's price, or the nearest known one; null with no price at all.
export function costBasis(
  sats: readonly number[],
  prices: readonly (number | null)[],
): CostBasis | null {
  const first = prices.find(price => price !== null) ?? null

  if (first === null) return null

  let price = first
  let held = 0
  let cost = 0
  let realized = 0

  sats.forEach((total, day) => {
    price = prices[day] ?? price

    const change = total - held

    if (change > 0) {
      cost += (change / 1e8) * price
    } else if (change < 0 && held > 0) {
      const basis = (cost * -change) / held

      realized += (-change / 1e8) * price - basis
      cost -= basis
    }

    held = total
  })

  const value = (held / 1e8) * price

  return {
    cost,
    average: held ? cost / (held / 1e8) : 0,
    value,
    gain: value - cost,
    realized,
  }
}
