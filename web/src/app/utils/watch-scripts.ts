import type { MultisigScript, WatchScript } from '../../../../shared/api'
import type { i18nKey } from '../i18n/i18n'

export const SCRIPTS: Readonly<Record<WatchScript | MultisigScript, i18nKey>> =
  {
    wpkh: 'Native SegWit (bc1q…)',
    tr: 'Taproot (bc1p…)',
    'sh-wpkh': 'Nested SegWit (3…)',
    pkh: 'Legacy (1…)',
    'wsh-multi': 'Native SegWit multisig (bc1q…)',
    'sh-wsh-multi': 'Nested SegWit multisig (3…)',
    'sh-multi': 'Legacy multisig (3…)',
  }
