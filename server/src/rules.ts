import { MAX_SATS } from '../../shared/api.ts'
import { DAY, toDay } from '../../shared/days.ts'

const GENESIS = Date.parse('2009-01-03T00:00:00Z')

// A calendar day from the genesis block to tomorrow, since it's already tomorrow somewhere.
export const isDay = (value: string) => {
  const time = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? Date.parse(`${value}T00:00:00Z`)
    : NaN

  return time >= GENESIS && time <= Date.now() + DAY && toDay(time) === value
}

export const feeFits = (sats: number, fee: number, feeFromAmount: boolean) =>
  feeFromAmount ? fee < sats : sats + fee <= MAX_SATS
