import { sha256 } from '@noble/hashes/sha2.js'
import { HDKey } from '@scure/bip32'
import { createBase58check, hex } from '@scure/base'
import {
  NETWORK,
  p2pkh,
  p2sh,
  p2tr,
  p2wpkh,
  TEST_NETWORK,
} from '@scure/btc-signer'
import type { WatchScript } from '../../shared/api.ts'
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

// A single-key descriptor over both chains: an optional key origin, then /<0;1>/*, /0/* or /1/*.
const DESCRIPTOR =
  /^(pkh|wpkh|tr|sh\(wpkh)\((?:\[[0-9a-f]{8}(?:\/\d+['h]?)*\])?(\w+)\/(?:<0;1>|0|1)\/\*\)\)?(?:#\w{8})?$/i

const base58check = createBase58check(sha256)

export interface Watch {
  // What CoinCounter stores: the key and script as a descriptor over both chains.
  readonly descriptor: string
  readonly script: WatchScript
  // Whether the script came from the caller's choice rather than the key or descriptor.
  readonly asked: boolean
  readonly test: boolean
  readonly chains: readonly [HDKey, HDKey]
}

export function readWatch(text: string, chosen: WatchScript): Watch {
  const trimmed = text.trim()
  const [, wrapper = '', key = trimmed] = DESCRIPTOR.exec(trimmed) ?? []

  if (!wrapper && !/^\w+$/.test(trimmed)) {
    fail(
      400,
      'CoinCounter can only watch an xpub, ypub or zpub, or a single-key descriptor.',
    )
  }

  let bytes: Uint8Array

  try {
    bytes = base58check.decode(key)
  } catch {
    fail(400, 'That key is mistyped or incomplete.')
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
    fail(400, 'That key is mistyped or incomplete.')
  }

  const named = SCRIPTS.get(wrapper.toLowerCase()) ?? version.script
  const script = named ?? chosen
  const root = HDKey.fromExtendedKey(key, version)
  const [open, close] = WRAPPERS[script]

  return {
    descriptor: `${open}${key}/<0;1>/*${close}`,
    script,
    asked: !named,
    test: version.test,
    chains: [root.deriveChild(0), root.deriveChild(1)],
  }
}

export function output(watch: Watch, chain: 0 | 1, index: number) {
  const key =
    watch.chains[chain].deriveChild(index).publicKey ??
    fail(500, 'Something went wrong.')
  const network = watch.test ? TEST_NETWORK : NETWORK
  const payment =
    watch.script === 'pkh'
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
