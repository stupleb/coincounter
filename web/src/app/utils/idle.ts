import type { I18n } from '../i18n/i18n'

// How long a browser may sit without activity before it signs out, in minutes; 0 is never.
export const IDLE_MINUTES = [0, 5, 15, 30, 60, 120, 240, 480, 1440] as const

export function idleTime(i18n: I18n, minutes: number) {
  if (!minutes) return i18n.t('Never')

  if (minutes === 1440) return i18n.t('1 day')

  if (minutes % 60 === 0) {
    return minutes === 60
      ? i18n.t('1 hour')
      : i18n.t('{count} hours', { count: minutes / 60 })
  }

  return minutes === 1
    ? i18n.t('1 minute')
    : i18n.t('{count} minutes', { count: minutes })
}
