import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hex } from '@scure/base'
import { Problem } from '../src/problem.ts'
import { output, readWatch, scripthash } from '../src/watch.ts'

const addresses = (text: string, script: 'wpkh' | 'tr' = 'wpkh') => {
  const watch = readWatch(text, script)

  return [
    output(watch, 0, 0).address,
    output(watch, 0, 1).address,
    output(watch, 1, 0).address,
  ]
}

const refusal = (text: string) => {
  try {
    readWatch(text, 'wpkh')
  } catch (error) {
    return error instanceof Problem ? error.message : String(error)
  }

  return null
}

test('a zpub derives the BIP 84 addresses', () => {
  assert.deepEqual(
    addresses(
      'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs',
    ),
    [
      'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu',
      'bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g',
      'bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el',
    ],
  )
})

test('an xpub read as Taproot derives the BIP 86 addresses', () => {
  const xpub =
    'xpub6BgBgsespWvERF3LHQu6CnqdvfEvtMcQjYrcRzx53QJjSxarj2afYWcLteoGVky7D3UKDP9QyrLprQ3VCECoY49yfdDEHGCtMMj92pReUsQ'
  const expected = [
    'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr',
    'bc1p4qhjn9zdvkux4e44uhx8tc55attvtyu358kutcqkudyccelu0was9fqzwh',
    'bc1p3qkhfews2uk44qtvauqyr2ttdsw7svhkl9nkm9s9c3x4ax5h60wqwruhk7',
  ]

  assert.deepEqual(addresses(xpub, 'tr'), expected)
  assert.deepEqual(
    addresses(`tr([73c5da0a/86h/0h/0h]${xpub}/<0;1>/*)#abcdefgh`),
    expected,
  )
  assert.equal(readWatch(xpub, 'tr').descriptor, `tr(${xpub}/<0;1>/*)`)
})

test('a prefix that names a script wins over the choice', () => {
  assert.equal(
    readWatch(
      'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs',
      'tr',
    ).script,
    'wpkh',
  )
})

test('private keys, typos and other descriptors are refused', () => {
  assert.equal(
    refusal(
      'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi',
    ),
    'That is a private key. CoinCounter only needs the public one, such as an xpub.',
  )
  assert.equal(
    refusal(
      'xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet9',
    ),
    'That key is mistyped or incomplete.',
  )
  assert.equal(
    refusal('wsh(sortedmulti(2,xpubA/<0;1>/*,xpubB/<0;1>/*))'),
    'CoinCounter can only watch an xpub, ypub or zpub, or a single-key descriptor.',
  )
  assert.equal(
    refusal(
      'xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8',
    ),
    null,
  )
})

test('the script hash Electrum servers index by', () => {
  assert.equal(
    scripthash(
      hex.decode('76a91462e907b15cbf27d5425399ebf6f0fb50ebb88f1888ac'),
    ),
    '8b01df4e368ea28f8dc0423bcf7a4923e3a12d307c875e47a0cfbf90b5c39161',
  )
})
