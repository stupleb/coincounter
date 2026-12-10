import { NOTE_LENGTH } from '../../shared/api.ts'
import { fail } from './problem.ts'

export interface Label {
  readonly txid: string
  readonly label: string
}

const TXID = /^[0-9a-f]{64}$/

// The transaction labels of a BIP 329 file, one JSON object per line; labels of other things are counted and passed over.
export function readLabels(text: string) {
  const labels: Label[] = []
  let other = 0

  text.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return

    let record: unknown

    try {
      record = JSON.parse(line)
    } catch {
      record = null
    }

    if (
      typeof record !== 'object' ||
      record === null ||
      typeof (record as { type?: unknown }).type !== 'string' ||
      typeof (record as { ref?: unknown }).ref !== 'string'
    ) {
      fail(400, 'Line {line} is not a BIP 329 label.', {
        line: String(index + 1),
      })
    }

    const { type, ref, label } = record as {
      type: string
      ref: string
      label?: unknown
    }
    const txid = ref.toLowerCase()

    if (
      type === 'tx' &&
      TXID.test(txid) &&
      typeof label === 'string' &&
      label.trim() &&
      label.length <= NOTE_LENGTH
    ) {
      labels.push({ txid, label: label.trim() })
    } else {
      other++
    }
  })

  if (!labels.length) {
    fail(400, 'That file holds no transaction labels.')
  }

  return { labels, other }
}

// A BIP 329 file of the labels, one line each.
export const labelsJsonl = (labels: readonly Label[]) =>
  labels
    .map(({ txid, label }) => JSON.stringify({ type: 'tx', ref: txid, label }))
    .join('\n') + (labels.length ? '\n' : '')
