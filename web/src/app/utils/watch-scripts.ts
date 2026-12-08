import type { WatchScript } from '../../../../shared/api'
import type { i18nKey } from '../i18n/i18n'

export const SCRIPTS: Readonly<Record<WatchScript, i18nKey>> = {
  wpkh: 'Native SegWit (bc1q…)',
  tr: 'Taproot (bc1p…)',
  'sh-wpkh': 'Nested SegWit (3…)',
  pkh: 'Legacy (1…)',
}
