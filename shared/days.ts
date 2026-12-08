export const DAY = 86_400_000

export const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)

export const after = (day: string, days: number) =>
  toDay(Date.parse(`${day}T00:00:00Z`) + days * DAY)
