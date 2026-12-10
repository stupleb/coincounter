import type { Entry, Wallet } from '../../shared/api.ts'

const HEADER = [
  'date',
  'wallet',
  'wallet_type',
  'entry',
  'amount',
  'fee',
  'fee_from_amount',
  'change',
  'balance',
  'other_wallet',
  'note',
  'wallet_archived',
  'wallet_excluded',
  'wallet_notes',
  'added',
  'txid',
]

const btc = (sats: number) => {
  const size = Math.abs(sats)
  const fraction = size % 1e8

  return `${sats < 0 ? '-' : ''}${(size - fraction) / 1e8}.${String(fraction).padStart(8, '0')}`
}

// A spreadsheet would run text that starts like a formula.
const text = (value: string) =>
  /^[=+\-@\t\r]/.test(value) ? `'${value}` : value

const field = (value: string) =>
  /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value

const columns = (wallet: Wallet, entry: Entry) =>
  entry.kind === 'tx'
    ? [
        'tx',
        btc(Math.abs(entry.change)),
        entry.fee ? btc(entry.fee) : '',
        '',
        btc(entry.change),
        btc(entry.after),
        text(entry.other?.name ?? ''),
      ]
    : entry.kind === 'balance' || entry.kind === 'node'
      ? [
          'balance',
          btc(entry.after),
          '',
          '',
          btc(entry.change),
          btc(entry.after),
          '',
        ]
      : [
          entry.from === wallet.id ? 'move_out' : 'move_in',
          btc(entry.sats),
          btc(entry.fee),
          String(entry.feeFromAmount),
          btc(entry.change),
          btc(entry.after),
          text(entry.other.name),
        ]

// One row per entry of every wallet, oldest first; a wallet with no entries gets an empty row.
export function ledgerCsv(
  ledger: readonly { wallet: Wallet; entries: readonly Entry[] }[],
) {
  const rows = ledger.flatMap(({ wallet, entries }) => {
    const flags = [
      String(wallet.archived),
      String(wallet.excluded),
      text(wallet.notes),
    ]

    return entries.length
      ? entries.map(entry => [
          entry.day,
          text(wallet.name),
          wallet.type,
          ...columns(wallet, entry),
          entry.kind === 'node'
            ? `LND: on-chain ${btc(entry.onchain)}, Lightning ${btc(entry.lightning)}`
            : entry.kind === 'tx'
              ? text(entry.label)
              : text(entry.note),
          ...flags,
          'added' in entry ? entry.added : '',
          entry.kind === 'tx' ? entry.txid : '',
        ])
      : [
          [
            '',
            text(wallet.name),
            wallet.type,
            '',
            '',
            '',
            '',
            '',
            btc(0),
            '',
            '',
            ...flags,
            '',
            '',
          ],
        ]
  })

  return [HEADER, ...rows]
    .map(row => row.map(field).join(',') + '\r\n')
    .join('')
}
