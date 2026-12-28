import { sha256 } from '@noble/hashes/sha2.js'
import { HDKey } from '@scure/bip32'
import { createBase58check, hex } from '@scure/base'
import {
  Address,
  NETWORK,
  OutScript,
  p2ms,
  p2pkh,
  p2sh,
  p2tr,
  p2wpkh,
  p2wsh,
  TEST_NETWORK,
} from '@scure/btc-signer'
import type {
  MultisigScript,
  WatchKind,
  WatchScript,
} from '../../shared/api.ts'
import { fail } from './problem.ts'

interface Version {
  readonly public: number
  readonly private: number
  readonly script: WatchScript | null
  readonly test: boolean
}

// SLIP-132 prefixes: xpub, ypub, zpub, then their test-network forms tpub, upub and vpub.
const VERSIONS: readonly Version[] = [
  { public: 0x0488b21e, private: 0x0488ade4, script: null, test: false },
  { public: 0x049d7cb2, private: 0x049d7878, script: 'sh-wpkh', test: false },
  { public: 0x04b24746, private: 0x04b2430c, script: 'wpkh', test: false },
  { public: 0x043587cf, private: 0x04358394, script: null, test: true },
  { public: 0x044a5262, private: 0x044a4e28, script: 'sh-wpkh', test: true },
  { public: 0x045f1cf6, private: 0x045f18bc, script: 'wpkh', test: true },
]

const WRAPPERS: Readonly<Record<WatchScript, readonly [string, string]>> = {
  pkh: ['pkh(', ')'],
  wpkh: ['wpkh(', ')'],
  'sh-wpkh': ['sh(wpkh(', '))'],
  tr: ['tr(', ')'],
}

const SCRIPTS = new Map<string, WatchScript>([
  ['pkh', 'pkh'],
  ['wpkh', 'wpkh'],
  ['sh(wpkh', 'sh-wpkh'],
  ['tr', 'tr'],
])

// A single-key descriptor: an optional key origin, then the chain, /<0;1>/*, /0/* or /1/*, and an optional checksum.
const DESCRIPTOR =
  /^(pkh|wpkh|tr|sh\(wpkh)\((?:\[[0-9a-f]{8}(?:\/\d+['h]?)*\])?(\w+)\/(<0;1>|0|1)\/\*\)\)?(?:#(\w{8}))?$/i

// A multisig descriptor: its script, sorted or not, the threshold, the keys, and an optional checksum.
const MULTISIG =
  /^(wsh|sh\(wsh|sh)\((sortedmulti|multi)\((\d+),([^()]+)\)\)(\)?)(?:#(\w{8}))?$/i

// One key of a multisig descriptor, as in a single-key one.
const KEY = /^(?:\[[0-9a-f]{8}(?:\/\d+['h]?)*\])?(\w+)\/(<0;1>|0|1)\/\*$/i

const MULTISIGS = new Map<string, MultisigScript>([
  ['wsh', 'wsh-multi'],
  ['sh(wsh', 'sh-wsh-multi'],
  ['sh', 'sh-multi'],
])

// The most keys each script takes: P2SH's 520-byte script limit, and the policy limit within P2WSH.
const MOST_KEYS: Readonly<Record<MultisigScript, number>> = {
  'wsh-multi': 20,
  'sh-wsh-multi': 20,
  'sh-multi': 15,
}

// BIP 380: the characters a descriptor may hold, and those of its checksum.
const INPUT =
  '0123456789()[],\'/*abcdefgh@:$%{}IJKLMNOPQRSTUVWXYZ&+-.;<=>?!^_|~ijklmnopqrstuvwxyzABCDEFGH`#"\\ '
const CHECKSUM = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const GENERATOR = [
  0xf5dee51989n,
  0xa9fdca3312n,
  0x1bab10e32dn,
  0x3706b1677an,
  0x644d626ffdn,
]

// The checksum a descriptor ends with after #, or null for a character no descriptor holds.
export function checksum(descriptor: string) {
  const symbols: number[] = []
  let groups: number[] = []

  for (const character of descriptor) {
    const value = INPUT.indexOf(character)

    if (value < 0) return null

    symbols.push(value & 31)
    groups.push(value >> 5)

    if (groups.length === 3) {
      symbols.push(groups[0]! * 9 + groups[1]! * 3 + groups[2]!)
      groups = []
    }
  }

  if (groups.length)
    symbols.push(groups.reduce((sum, group) => sum * 3 + group))

  let code = 1n

  for (const value of [...symbols, 0, 0, 0, 0, 0, 0, 0, 0]) {
    const top = code >> 35n

    code = ((code & 0x7ffffffffn) << 5n) ^ BigInt(value)
    GENERATOR.forEach((generator, bit) => {
      if ((top >> BigInt(bit)) & 1n) code ^= generator
    })
  }

  code ^= 1n

  return Array.from(
    { length: 8 },
    (_, index) => CHECKSUM[Number((code >> BigInt(5 * (7 - index))) & 31n)],
  ).join('')
}

type Parsed = {
  readonly keys: readonly string[]
  readonly chain: string
  // The descriptor without its checksum, with each chain as /*.
  readonly shape: string
} & (
  | {
      // Null when the descriptor names no script and the key's prefix may.
      readonly script: WatchScript | null
      readonly multisig: null
    }
  | {
      readonly script: MultisigScript
      readonly multisig: {
        readonly threshold: number
        readonly sorted: boolean
      }
    }
)

// A single-key or multisig descriptor, its checksum checked when it has one; null for anything else.
function parse(text: string): Parsed | null {
  const at = text.indexOf('#')

  if (at >= 0 && checksum(text.slice(0, at)) !== text.slice(at + 1)) {
    fail(
      400,
      'The checksum of that descriptor does not match. Copy it again from your wallet app.',
    )
  }

  const shape = text
    .replace(/#\w{8}$/, '')
    .replace(/\/(?:<0;1>|0|1)\/\*/g, '/*')
  const single = DESCRIPTOR.exec(text)

  if (single) {
    return {
      script: SCRIPTS.get((single[1] ?? '').toLowerCase()) ?? null,
      keys: [single[2] ?? ''],
      multisig: null,
      chain: single[3] ?? '',
      shape,
    }
  }

  const [, wrapper = '', kind = '', threshold = '', list = '', close] =
    MULTISIG.exec(text) ?? []
  const script = MULTISIGS.get(wrapper.toLowerCase())
  const keys = list.split(',').map(key => KEY.exec(key))
  const chains = new Set(keys.map(key => key?.[2]))

  if (
    !script ||
    (close === ')') !== (script === 'sh-wsh-multi') ||
    keys.some(key => !key) ||
    chains.size !== 1
  ) {
    return null
  }

  return {
    script,
    keys: keys.map(key => key?.[1] ?? ''),
    multisig: {
      threshold: Number(threshold),
      sorted: kind.toLowerCase() === 'sortedmulti',
    },
    chain: [...chains][0] ?? '',
    shape,
  }
}

// One descriptor, or the receiving and change pair many wallets export.
function descriptor(text: string) {
  const parts = text.split(/\s+/)
  const found = parts.map(parse)

  if (parts.length === 1) return found[0] ?? null

  const [receive, change] = found

  if (
    parts.length !== 2 ||
    !receive ||
    !change ||
    receive.shape !== change.shape ||
    new Set([receive.chain, change.chain]).size !== 2 ||
    receive.chain === '<0;1>' ||
    change.chain === '<0;1>'
  ) {
    fail(
      400,
      'Paste one descriptor, or the receiving and change descriptors of one wallet.',
    )
  }

  return receive
}

const base58check = createBase58check(sha256)

const NETWORKS = [
  { network: NETWORK, test: false },
  { network: TEST_NETWORK, test: true },
  { network: { ...TEST_NETWORK, bech32: 'bcrt' }, test: true },
] as const

const ADDR = /^addr\(([^()]+)\)(?:#(\w{8}))?$/i

// One address, bare or as an addr() descriptor, on any network; null for anything else.
function address(text: string) {
  const [, inner = text, sum] = ADDR.exec(text) ?? []

  if (sum && checksum(text.slice(0, text.lastIndexOf('#'))) !== sum) {
    fail(
      400,
      'The checksum of that descriptor does not match. Copy it again from your wallet app.',
    )
  }

  const plain = /^(BC|TB|BCRT)1[0-9A-Z]+$/.test(inner)
    ? inner.toLowerCase()
    : inner

  for (const { network, test } of NETWORKS) {
    try {
      return {
        address: plain,
        script: OutScript.encode(Address(network).decode(plain)),
        test,
      }
    } catch {
      continue
    }
  }

  if (inner !== text) {
    fail(400, 'That key or address is mistyped or incomplete.')
  }

  return null
}

export interface Watch {
  // What CoinCounter stores: an address, or the key or keys and script as a descriptor over both chains.
  readonly descriptor: string
  readonly script: WatchKind
  // Whether the script came from the caller's choice rather than the key or descriptor.
  readonly asked: boolean
  readonly test: boolean
  readonly multisig: {
    readonly threshold: number
    readonly sorted: boolean
  } | null
  // Each key's receiving and change chains.
  readonly keys: readonly (readonly [HDKey, HDKey])[]
  readonly address: {
    readonly address: string
    readonly script: Uint8Array
  } | null
}

// An extended public key, refused when it is private, mistyped or of an unknown kind.
function extended(key: string) {
  let bytes: Uint8Array

  try {
    bytes = base58check.decode(key)
  } catch {
    fail(400, 'That key or address is mistyped or incomplete.')
  }

  const prefix = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0)
  const version = VERSIONS.find(known => known.public === prefix)

  if (VERSIONS.some(known => known.private === prefix)) {
    fail(
      400,
      'That is a private key. CoinCounter only needs the public one, such as an xpub.',
    )
  }

  if (!version || bytes.length !== 78) {
    fail(400, 'That key or address is mistyped or incomplete.')
  }

  const root = HDKey.fromExtendedKey(key, version)

  return {
    version,
    chains: [root.deriveChild(0), root.deriveChild(1)] as const,
  }
}

export function readWatch(text: string, chosen: WatchScript): Watch {
  const trimmed = text.trim()
  const single = address(trimmed)

  if (single) {
    return {
      descriptor: `addr(${single.address})`,
      script: 'addr',
      asked: false,
      test: single.test,
      multisig: null,
      keys: [],
      address: { address: single.address, script: single.script },
    }
  }

  const parsed = descriptor(trimmed)

  if (!parsed && !/^\w+$/.test(trimmed)) {
    fail(
      400,
      'CoinCounter can watch an xpub, ypub or zpub, a single-key or multisig descriptor, or an address.',
    )
  }

  const names = parsed?.keys ?? [trimmed]
  const keys = names.map(extended)
  const test = keys[0]?.version.test ?? false

  if (parsed?.multisig) {
    const { script, multisig } = parsed
    const { threshold, sorted } = multisig

    if (keys.some(key => key.version.test !== test)) {
      fail(
        400,
        'The keys of that multisig descriptor are for different networks.',
      )
    }

    if (
      threshold < 1 ||
      threshold > keys.length ||
      keys.length > MOST_KEYS[script]
    ) {
      fail(
        400,
        'That multisig descriptor has too many keys, or a threshold its keys cannot meet.',
      )
    }

    const inner = `${sorted ? 'sortedmulti' : 'multi'}(${threshold},${names.map(name => `${name}/<0;1>/*`).join(',')})`

    return {
      descriptor:
        script === 'wsh-multi'
          ? `wsh(${inner})`
          : script === 'sh-wsh-multi'
            ? `sh(wsh(${inner}))`
            : `sh(${inner})`,
      script,
      asked: false,
      test,
      multisig,
      keys: keys.map(key => key.chains),
      address: null,
    }
  }

  const [key] = keys
  const named = parsed?.script ?? key?.version.script
  const script = named ?? chosen
  const [open, close] = WRAPPERS[script]

  return {
    descriptor: `${open}${names[0]}/<0;1>/*${close}`,
    script,
    asked: !named,
    test,
    multisig: null,
    keys: keys.map(key => key.chains),
    address: null,
  }
}

const compare = (a: Uint8Array, b: Uint8Array) =>
  hex.encode(a).localeCompare(hex.encode(b))

export function output(watch: Watch, chain: 0 | 1, index: number) {
  if (watch.address) return watch.address

  const network = watch.test ? TEST_NETWORK : NETWORK
  const keys = watch.keys.map(
    chains =>
      chains[chain].deriveChild(index).publicKey ??
      fail(500, 'Something went wrong.'),
  )
  const [key = new Uint8Array()] = keys
  const multisig =
    watch.multisig &&
    p2ms(
      watch.multisig.threshold,
      watch.multisig.sorted ? keys.toSorted(compare) : keys,
    )
  const payment =
    watch.script === 'wsh-multi' && multisig
      ? p2wsh(multisig, network)
      : watch.script === 'sh-wsh-multi' && multisig
        ? p2sh(p2wsh(multisig, network), network)
        : watch.script === 'sh-multi' && multisig
          ? p2sh(multisig, network)
          : watch.script === 'pkh'
            ? p2pkh(key, network)
            : watch.script === 'wpkh'
              ? p2wpkh(key, network)
              : watch.script === 'sh-wpkh'
                ? p2sh(p2wpkh(key, network), network)
                : p2tr(key.subarray(1), undefined, network)

  return { address: payment.address ?? '', script: payment.script }
}

// How Electrum servers name an output script.
export const scripthash = (script: Uint8Array) =>
  hex.encode(sha256(script).reverse())
