import type { Explorer, ExplorerName } from '../../../../shared/api'
import type { i18nKey } from '../i18n/i18n'

export const EXPLORERS: Readonly<Record<ExplorerName, i18nKey>> = {
  mempool: 'Open in your Mempool',
  'bitcoin-ui': 'Open in Start9 Bitcoin UI',
}

// The explorer at the address most like the one this page was opened at.
export function explorerAt(
  explorer: Explorer | null,
  { hostname, protocol }: Location,
) {
  const urls = explorer?.urls.map(url => new URL(url)) ?? []
  const onion = (url: URL) =>
    url.hostname.endsWith('.onion') === hostname.endsWith('.onion')
  const found =
    urls.find(url => url.hostname === hostname) ??
    urls.find(url => onion(url) && url.protocol === protocol) ??
    urls.find(onion)

  return explorer && found
    ? { name: explorer.name, url: found.href.replace(/\/$/, '') }
    : null
}
