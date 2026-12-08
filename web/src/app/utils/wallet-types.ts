import type { WalletType } from '../../../../shared/api'
import type { i18nKey } from '../i18n/i18n'

export const TYPES: Record<
  WalletType,
  { readonly label: i18nKey; readonly icon: string }
> = {
  hardware: { label: 'Hardware wallet', icon: '@tui.usb' },
  mobile: { label: 'Mobile wallet', icon: '@tui.smartphone' },
  desktop: { label: 'Desktop wallet', icon: '@tui.monitor' },
  exchange: { label: 'Exchange', icon: '@tui.landmark' },
  lightning: { label: 'Lightning wallet', icon: '@tui.zap' },
  multisig: { label: 'Multisig', icon: '@tui.users' },
  other: { label: 'Other', icon: '@tui.wallet' },
}
