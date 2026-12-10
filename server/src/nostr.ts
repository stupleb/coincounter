import { hex } from '@scure/base'
import { wrapEvent } from 'nostr-tools/nip17'
import { decode, npubEncode, nsecEncode } from 'nostr-tools/nip19'
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  verifyEvent,
  type NostrEvent,
} from 'nostr-tools/pure'
import { SocksProxyAgent } from 'socks-proxy-agent'
import WebSocket from 'ws'
import type { ChannelConfigs } from '../../shared/api.ts'

const TIMEOUT = 15_000

export const isOnion = (url: string) =>
  URL.parse(url)?.hostname.endsWith('.onion') ?? false

// The hex public key of an npub or of 64 hex digits, or null.
export function publicKeyOf(text: string): string | null {
  if (/^[0-9a-f]{64}$/i.test(text)) return text.toLowerCase()

  try {
    const decoded = decode(text)

    return decoded.type === 'npub' ? decoded.data : null
  } catch {
    return null
  }
}

export const newKey = () => hex.encode(generateSecretKey())

export const senderOf = (key: string) =>
  npubEncode(getPublicKey(hex.decode(key)))

export const nsecOf = (key: string) => nsecEncode(hex.decode(key))

// Sends `out` to the relay and resolves with the first value `done` returns for a message from it.
function talk<T>(
  url: string,
  socks: string | null,
  out: readonly unknown[],
  done: (message: unknown[]) => T | undefined,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, {
      handshakeTimeout: TIMEOUT,
      ...(isOnion(url) && {
        agent: new SocksProxyAgent(`socks5h://${socks}`),
      }),
    })
    const timer = setTimeout(() => {
      socket.terminate()
      reject(new Error(`${url}: no answer in ${TIMEOUT / 1000} s`))
    }, TIMEOUT)
    const end = (finish: () => void) => {
      clearTimeout(timer)
      socket.close()
      finish()
    }

    socket.on('open', () => socket.send(JSON.stringify(out)))
    socket.on('message', data => {
      let message: unknown

      try {
        message = JSON.parse(String(data))
      } catch {
        return
      }

      const value = Array.isArray(message) ? done(message) : undefined

      if (value !== undefined) end(() => resolve(value))
    })
    socket.on('error', error =>
      end(() => reject(new Error(`${url}: ${error.message}`))),
    )
    socket.on('close', () =>
      end(() => reject(new Error(`${url}: closed the connection`))),
    )
  })
}

async function publish(url: string, event: NostrEvent, socks: string | null) {
  const [accepted, reason] = await talk(
    url,
    socks,
    ['EVENT', event],
    ([type, id, ok, why]) =>
      type === 'OK' && id === event.id
        ? [ok === true, String(why ?? '')]
        : undefined,
  )

  if (!accepted) throw new Error(`${url} refused the message: ${reason}`)
}

// The relays the key's newest kind 10050 list, as any of `relays` has it, names for its direct messages.
async function inboxes(
  relays: readonly string[],
  publicKey: string,
  socks: string | null,
) {
  const lists = await Promise.allSettled(
    relays.map(url => {
      const found: NostrEvent[] = []

      return talk(
        url,
        socks,
        ['REQ', 'inbox', { kinds: [10050], authors: [publicKey], limit: 1 }],
        ([type, , event]) => {
          if (type === 'EVENT') {
            found.push(event as NostrEvent)

            return undefined
          }

          return type === 'EOSE' ? found : undefined
        },
      )
    }),
  )
  const newest = lists
    .flatMap(list => (list.status === 'fulfilled' ? list.value : []))
    .filter(event => event.pubkey === publicKey && verifyEvent(event))
    .sort((a, b) => b.created_at - a.created_at)[0]

  return (newest?.tags ?? [])
    .filter(
      ([name, url]) =>
        name === 'relay' && URL.parse(url ?? '')?.protocol.startsWith('ws'),
    )
    .map(([, url]) => url ?? '')
}

// Sends the text as a NIP-17 direct message to the relays given and the recipient's own; resolves once one took it.
export async function sendNostr(
  config: ChannelConfigs['nostr'],
  key: string,
  text: string,
  socks: string | null,
) {
  const to = publicKeyOf(config.to) ?? ''
  const relays = [
    ...new Set([
      ...config.relays,
      ...(await inboxes(config.relays, to, socks)),
    ]),
  ].filter(url => socks || !isOnion(url))
  const wrap = wrapEvent(hex.decode(key), { publicKey: to }, text)
  const sent = await Promise.allSettled(
    relays.map(url => publish(url, wrap, socks)),
  )
  const failed = sent.find(result => result.status === 'rejected')

  if (!sent.some(result => result.status === 'fulfilled')) {
    throw failed?.reason ?? new Error('no relay to send to')
  }
}

// Names the sender CoinCounter on the relays given, so a client shows that rather than a bare key.
export async function nameSender(
  config: ChannelConfigs['nostr'],
  key: string,
  socks: string | null,
) {
  const profile = finalizeEvent(
    {
      kind: 0,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: JSON.stringify({ name: 'CoinCounter' }),
    },
    hex.decode(key),
  )

  await Promise.allSettled(
    config.relays.map(url => publish(url, profile, socks)),
  )
}
