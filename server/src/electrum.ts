import { isIP, connect as plain, type Socket } from 'node:net'
import { connect as secure, type TLSSocket } from 'node:tls'
import type { ElectrumSettings } from '../../shared/api.ts'
import { logs } from './logs.ts'
import { fail, Problem } from './problem.ts'

export interface Server {
  readonly host: string
  readonly port: number
  readonly tls: boolean
  // The certificate trusted on first use, as a SHA-256 fingerprint; empty to accept any.
  readonly fingerprint: string
}

// host:port, with an IPv6 host in brackets.
const ADDRESS = /^(?:\[([0-9a-f:.]+)\]|([\w.-]+)):(\d{1,5})$/i

// The host and port of host:port, or null when the address is empty or not host:port.
export function hostPort(address: string) {
  const [, ipv6, name, port = '0'] = ADDRESS.exec(address) ?? []
  const host = ipv6 ?? name

  return host && Number(port) >= 1 && Number(port) <= 65535
    ? { host, port: Number(port) }
    : null
}

// Where the settings point, or null when the address is empty or not host:port.
export function serverAt({
  address,
  tls,
  fingerprint,
}: ElectrumSettings): Server | null {
  const at = hostPort(address)

  return at && { ...at, tls, fingerprint }
}

const MAINNET =
  '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f'

// Far more than the longest history or transaction a server sends.
const MAX_LINE = 32 * 1024 * 1024

const unreachable = (cause?: unknown) =>
  new Problem(
    502,
    'CoinCounter could not reach the Electrum server.',
    undefined,
    cause,
  )

const silent = (seconds: number) => new Error(`no answer in ${seconds} s`)

// The JSON object in text, or null when it holds anything else.
export const jsonObject = (text: string) => {
  try {
    const value: unknown = JSON.parse(text)

    return typeof value === 'object' && value !== null
      ? (value as Readonly<Record<string, unknown>>)
      : null
  } catch {
    return null
  }
}

// One connection to an Electrum server, speaking JSON-RPC a line at a time.
export class Electrum {
  readonly fingerprint: string
  software = ''
  private readonly socket: Socket
  private readonly waiting = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: unknown) => void }
  >()
  private buffer = ''
  private count = 0

  private constructor(socket: Socket, fingerprint: string) {
    this.socket = socket
    this.fingerprint = fingerprint
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => this.read(chunk))
    socket.on('close', () => this.drop(unreachable(new Error('closed'))))
    socket.on('error', error => this.drop(unreachable(error)))
  }

  static async open(server: Server, timeout = 15_000): Promise<Electrum> {
    const socket = await new Promise<Socket>((resolve, reject) => {
      const connection = server.tls
        ? secure({
            host: server.host,
            port: server.port,
            servername: isIP(server.host) ? undefined : server.host,
            rejectUnauthorized: false,
          })
        : plain({ host: server.host, port: server.port })
      const timer = setTimeout(() => {
        connection.destroy()
        reject(unreachable(silent(timeout / 1000)))
      }, timeout)

      connection.once(server.tls ? 'secureConnect' : 'connect', () => {
        clearTimeout(timer)
        resolve(connection)
      })
      connection.once('error', error => {
        clearTimeout(timer)
        reject(unreachable(error))
      })
    })
    const fingerprint = server.tls
      ? (socket as TLSSocket).getPeerCertificate().fingerprint256
      : ''

    if (server.fingerprint && fingerprint !== server.fingerprint) {
      socket.destroy()
      fail(
        502,
        'The certificate of the Electrum server has changed. Test the connection again to trust the new one.',
      )
    }

    const electrum = new Electrum(socket, fingerprint)

    try {
      const version = await electrum.request('server.version', [
        'CoinCounter',
        '1.4',
      ])

      if (!Array.isArray(version)) throw unreachable()

      electrum.software = String(version[0])
    } catch {
      electrum.close()
      fail(502, 'That server did not answer like an Electrum server.')
    }

    return electrum
  }

  request<T = unknown>(
    method: string,
    params: readonly unknown[] = [],
    timeout = 30_000,
  ): Promise<T> {
    const id = ++this.count

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        reject(unreachable(silent(timeout / 1000)))
      }, timeout)

      const start = performance.now()

      this.waiting.set(id, {
        resolve: value => {
          clearTimeout(timer)
          logs.debug(
            `electrum: ${method} in ${Math.round(performance.now() - start)} ms`,
          )
          resolve(value as T)
        },
        reject: error => {
          clearTimeout(timer)
          reject(error)
        },
      })
      this.socket.write(
        `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`,
      )
    })
  }

  // Whether the server follows the main Bitcoin network rather than a test one.
  async mainnet() {
    const features = await this.request<{ genesis_hash?: string }>(
      'server.features',
    )

    return features.genesis_hash === MAINNET
  }

  close() {
    this.socket.destroy()
  }

  private read(chunk: string) {
    const lines = (this.buffer + chunk).split('\n')

    this.buffer = lines.pop() ?? ''

    if (this.buffer.length > MAX_LINE) {
      this.refuse()

      return
    }

    for (const line of lines.filter(Boolean)) {
      const message = jsonObject(line) as {
        id?: number
        result?: unknown
        error?: { message?: string }
      } | null

      if (!message) {
        this.refuse()

        return
      }

      const waiting = this.waiting.get(message.id ?? -1)

      this.waiting.delete(message.id ?? -1)

      if (message.error) {
        waiting?.reject(
          new Problem(502, 'The Electrum server refused a request: {reason}', {
            reason: String(message.error.message ?? ''),
          }),
        )
      } else {
        waiting?.resolve(message.result)
      }
    }
  }

  private refuse() {
    this.drop(
      new Problem(502, 'That server did not answer like an Electrum server.'),
    )
    this.socket.destroy()
  }

  private drop(error: Problem) {
    for (const { reject } of this.waiting.values()) reject(error)

    this.waiting.clear()
  }
}
