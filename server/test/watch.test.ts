import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hex } from '@scure/base'
import { Problem } from '../src/problem.ts'
import { checksum, output, readWatch, scripthash } from '../src/watch.ts'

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
    addresses(`tr([73c5da0a/86h/0h/0h]${xpub}/<0;1>/*)#xf07c0qd`),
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
    'That key or address is mistyped or incomplete.',
  )
  assert.equal(
    refusal('tr(xpubA/<0;1>/*,{pk(xpubB/<0;1>/*)})'),
    'CoinCounter can watch an xpub, ypub or zpub, a single-key or multisig descriptor, or an address.',
  )
  assert.equal(
    refusal(
      'xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8',
    ),
    null,
  )
})

test('a single address is watched as itself, on every chain and index', () => {
  const zpub = readWatch(
    'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs',
    'wpkh',
  )
  const first = output(zpub, 0, 0)
  const watch = readWatch(first.address, 'tr')

  assert.equal(watch.descriptor, `addr(${first.address})`)
  assert.equal(watch.script, 'addr')
  assert.equal(watch.asked, false)
  assert.equal(watch.test, false)
  assert.deepEqual(output(watch, 1, 7), first)
  assert.equal(
    readWatch(first.address.toUpperCase(), 'wpkh').descriptor,
    watch.descriptor,
  )
  assert.equal(
    readWatch(
      `addr(${first.address})#${checksum(`addr(${first.address})`)}`,
      'wpkh',
    ).descriptor,
    watch.descriptor,
  )
})

test('addresses of every type and network are read, and a wrong one refused', () => {
  for (const [address, test] of [
    ['1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2', false],
    ['3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy', false],
    ['bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297', false],
    ['tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx', true],
    ['bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080', true],
  ] as const) {
    const watch = readWatch(address, 'wpkh')

    assert.equal(output(watch, 0, 0).address, address)
    assert.equal(watch.test, test)
  }

  assert.equal(
    refusal('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdx'),
    'That key or address is mistyped or incomplete.',
  )
  assert.equal(
    refusal('addr(1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN3)'),
    'That key or address is mistyped or incomplete.',
  )
  assert.equal(
    refusal('addr(1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2)#aaaaaaaa'),
    'The checksum of that descriptor does not match. Copy it again from your wallet app.',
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

// Alice's regtest wallet, with the checksums Bitcoin Core gives each chain.
const ALICE =
  'wpkh([ceeda39f/84h/1h/0h]tpubDCgbMh4vViCR3RdwTmQpE4EPRvNLPEsUBDHmdNZJEMGYrUuiLF3aMTftEEZaxUxdgEQUdZXqE58BHJNQnKLSATMaMMgrjsPbRxj4m9E6deh'
const RECEIVE = `${ALICE}/0/*)#vryw4smw`
const CHANGE = `${ALICE}/1/*)#ahp0g9tk`

test('a descriptor checksum is the one BIP 380 and Bitcoin Core give', () => {
  assert.equal(checksum('raw(deadbeef)'), '89f8spxm')
  assert.equal(checksum(`${ALICE}/0/*)`), 'vryw4smw')
  assert.equal(checksum(`${ALICE}/1/*)`), 'ahp0g9tk')
})

test('the receiving and change descriptors together watch the same wallet as either', () => {
  const pair = readWatch(`${RECEIVE}\n${CHANGE}`, 'tr')

  assert.equal(pair.descriptor, readWatch(RECEIVE, 'tr').descriptor)
  assert.equal(pair.descriptor, readWatch(CHANGE, 'tr').descriptor)
  assert.equal(pair.script, 'wpkh')
  assert.equal(pair.asked, false)
  assert.equal(
    output(pair, 1, 0).address,
    output(readWatch(RECEIVE, 'tr'), 1, 0).address,
  )
})

test('a wrong checksum, or descriptors that are not one wallet, are refused', () => {
  const pair =
    'Paste one descriptor, or the receiving and change descriptors of one wallet.'

  assert.equal(
    refusal(`${ALICE}/0/*)#vryw4smx`),
    'The checksum of that descriptor does not match. Copy it again from your wallet app.',
  )
  assert.equal(refusal(`${RECEIVE} ${RECEIVE}`), pair)
  assert.equal(refusal(`${RECEIVE} ${CHANGE} ${CHANGE}`), pair)
  assert.equal(
    refusal(`${RECEIVE} ${ALICE.replace('wpkh(', 'tr(')}/1/*)`),
    pair,
  )
  assert.equal(refusal(`${RECEIVE} ${ALICE}/<0;1>/*)`), pair)
})

// Three cosigners at m/48'/0'/0'/2', from fixed seeds; the addresses are Bitcoin Core 28.1's deriveaddresses.
const COSIGNERS = [
  'xpub6E64WfdQwBGz85XhbZryr9gUGUPBgoSu5WV6tJWpzAvgAmpVpdPHkT3XYm9R5J6MeWzvLQoz4q845taC9Q28XutbptxAmg7q8QPkjvTL4oi',
  'xpub6DwQ4gBCmJZM3TaKogP41tpjuEwnMH2nWEi3PFev37LfsWPvjZrh1GfAG8xvoDYMPWGKG1oBPMCfKpkVbJtUHRaqRdCb6X6o1e9PQTVK88a',
  'xpub6DuE9tmT2f7qUpcAK7bBvrhS1uf8x2c4paV6tdGRD1htEcueVE2xk9ynFQfQZMK7tNNfhspnFQsd6HkJnhGzkZyDVhdCvcBsf3fenyt5qde',
]
const ORIGINS = ['3442193e', 'bd16bee5', '41d63b50']
const cosigner = (index: number, chain: string) =>
  `[${ORIGINS[index]}/48h/0h/0h/2h]${COSIGNERS[index]}/${chain}/*`

test('multisig descriptors derive the addresses Bitcoin Core does', () => {
  const first = (text: string, chain: 0 | 1 = 0) => {
    const watch = readWatch(text, 'wpkh')

    return [output(watch, chain, 0).address, output(watch, chain, 1).address]
  }

  assert.deepEqual(
    first(
      'wsh(sortedmulti(2,[3442193e/48h/0h/0h/2h]xpub6E64WfdQwBGz85XhbZryr9gUGUPBgoSu5WV6tJWpzAvgAmpVpdPHkT3XYm9R5J6MeWzvLQoz4q845taC9Q28XutbptxAmg7q8QPkjvTL4oi/0/*,[bd16bee5/48h/0h/0h/2h]xpub6DwQ4gBCmJZM3TaKogP41tpjuEwnMH2nWEi3PFev37LfsWPvjZrh1GfAG8xvoDYMPWGKG1oBPMCfKpkVbJtUHRaqRdCb6X6o1e9PQTVK88a/0/*,[41d63b50/48h/0h/0h/2h]xpub6DuE9tmT2f7qUpcAK7bBvrhS1uf8x2c4paV6tdGRD1htEcueVE2xk9ynFQfQZMK7tNNfhspnFQsd6HkJnhGzkZyDVhdCvcBsf3fenyt5qde/0/*))#kj3qwa7d',
    ),
    [
      'bc1q2drk5mz22swkwv86g5aq6hh77j5x6q0uynvrt45a3g5n3vm200tq3yt6rq',
      'bc1qc9z645y6eegfr0sj05c38hflrdftdh6wdlydpemmhpxh0842q3fq8g5e4x',
    ],
  )
  assert.deepEqual(
    first(
      'wsh(sortedmulti(2,[3442193e/48h/0h/0h/2h]xpub6E64WfdQwBGz85XhbZryr9gUGUPBgoSu5WV6tJWpzAvgAmpVpdPHkT3XYm9R5J6MeWzvLQoz4q845taC9Q28XutbptxAmg7q8QPkjvTL4oi/0/*,[bd16bee5/48h/0h/0h/2h]xpub6DwQ4gBCmJZM3TaKogP41tpjuEwnMH2nWEi3PFev37LfsWPvjZrh1GfAG8xvoDYMPWGKG1oBPMCfKpkVbJtUHRaqRdCb6X6o1e9PQTVK88a/0/*,[41d63b50/48h/0h/0h/2h]xpub6DuE9tmT2f7qUpcAK7bBvrhS1uf8x2c4paV6tdGRD1htEcueVE2xk9ynFQfQZMK7tNNfhspnFQsd6HkJnhGzkZyDVhdCvcBsf3fenyt5qde/0/*))#kj3qwa7d',
      1,
    ),
    [
      'bc1q7je0pwdfs09wjqx8e4xve37ntgzsy9kp94d0ezlej7lkmnw2rqqs3ctst7',
      'bc1qfkw988n9r7h5wauql5a83e7gnhw3h9pujw6r35ej5dwaqg5cw86synaqru',
    ],
  )
  assert.deepEqual(
    first(
      'sh(wsh(sortedmulti(2,[3442193e/48h/0h/0h/2h]xpub6E64WfdQwBGz85XhbZryr9gUGUPBgoSu5WV6tJWpzAvgAmpVpdPHkT3XYm9R5J6MeWzvLQoz4q845taC9Q28XutbptxAmg7q8QPkjvTL4oi/0/*,[bd16bee5/48h/0h/0h/2h]xpub6DwQ4gBCmJZM3TaKogP41tpjuEwnMH2nWEi3PFev37LfsWPvjZrh1GfAG8xvoDYMPWGKG1oBPMCfKpkVbJtUHRaqRdCb6X6o1e9PQTVK88a/0/*,[41d63b50/48h/0h/0h/2h]xpub6DuE9tmT2f7qUpcAK7bBvrhS1uf8x2c4paV6tdGRD1htEcueVE2xk9ynFQfQZMK7tNNfhspnFQsd6HkJnhGzkZyDVhdCvcBsf3fenyt5qde/0/*)))#9h2c4xle',
    ),
    [
      '3Ek9hTPmWqAgBBDSNpYQ1McsXxShiXBBrM',
      '3KT79KePmNvcS5Q8nTcyJnBXduxnVkf25R',
    ],
  )
  assert.deepEqual(
    first(
      'sh(sortedmulti(2,[3442193e/48h/0h/0h/2h]xpub6E64WfdQwBGz85XhbZryr9gUGUPBgoSu5WV6tJWpzAvgAmpVpdPHkT3XYm9R5J6MeWzvLQoz4q845taC9Q28XutbptxAmg7q8QPkjvTL4oi/0/*,[bd16bee5/48h/0h/0h/2h]xpub6DwQ4gBCmJZM3TaKogP41tpjuEwnMH2nWEi3PFev37LfsWPvjZrh1GfAG8xvoDYMPWGKG1oBPMCfKpkVbJtUHRaqRdCb6X6o1e9PQTVK88a/0/*,[41d63b50/48h/0h/0h/2h]xpub6DuE9tmT2f7qUpcAK7bBvrhS1uf8x2c4paV6tdGRD1htEcueVE2xk9ynFQfQZMK7tNNfhspnFQsd6HkJnhGzkZyDVhdCvcBsf3fenyt5qde/0/*))#0cxwrevx',
    ),
    [
      '36WaQcdu7doQNmDuGy4FM2RTYUwpGkFC1n',
      '34TkzYEf7U4bb2jwzRMN7ZmD5Kp2f6Akfb',
    ],
  )
  assert.deepEqual(
    first(
      'wsh(multi(2,[3442193e/48h/0h/0h/2h]xpub6E64WfdQwBGz85XhbZryr9gUGUPBgoSu5WV6tJWpzAvgAmpVpdPHkT3XYm9R5J6MeWzvLQoz4q845taC9Q28XutbptxAmg7q8QPkjvTL4oi/0/*,[bd16bee5/48h/0h/0h/2h]xpub6DwQ4gBCmJZM3TaKogP41tpjuEwnMH2nWEi3PFev37LfsWPvjZrh1GfAG8xvoDYMPWGKG1oBPMCfKpkVbJtUHRaqRdCb6X6o1e9PQTVK88a/0/*,[41d63b50/48h/0h/0h/2h]xpub6DuE9tmT2f7qUpcAK7bBvrhS1uf8x2c4paV6tdGRD1htEcueVE2xk9ynFQfQZMK7tNNfhspnFQsd6HkJnhGzkZyDVhdCvcBsf3fenyt5qde/0/*))#aedkqv8u',
    ),
    [
      'bc1q6gag9jfxl5ct74632gjdeemrzzfzlnnpevd7zyntd780egnf57mq63qwv0',
      'bc1qc9z645y6eegfr0sj05c38hflrdftdh6wdlydpemmhpxh0842q3fq8g5e4x',
    ],
  )
  assert.deepEqual(
    first(
      'wsh(multi(2,[41d63b50/48h/0h/0h/2h]xpub6DuE9tmT2f7qUpcAK7bBvrhS1uf8x2c4paV6tdGRD1htEcueVE2xk9ynFQfQZMK7tNNfhspnFQsd6HkJnhGzkZyDVhdCvcBsf3fenyt5qde/0/*,[3442193e/48h/0h/0h/2h]xpub6E64WfdQwBGz85XhbZryr9gUGUPBgoSu5WV6tJWpzAvgAmpVpdPHkT3XYm9R5J6MeWzvLQoz4q845taC9Q28XutbptxAmg7q8QPkjvTL4oi/0/*,[bd16bee5/48h/0h/0h/2h]xpub6DwQ4gBCmJZM3TaKogP41tpjuEwnMH2nWEi3PFev37LfsWPvjZrh1GfAG8xvoDYMPWGKG1oBPMCfKpkVbJtUHRaqRdCb6X6o1e9PQTVK88a/0/*))#m4gnngzs',
    ),
    [
      'bc1qqmww6vyawsd7vlcd270wgkajhn65r2kj732epjxemgj5r6hmvz4sep2jyr',
      'bc1q8mhrg8uqwyzajzj9g3252z725tkl5zgfuzsz7lu536pzgxfzv97s6d7shu',
    ],
  )
})

test('a multisig wallet is stored over both chains, from one descriptor or the receiving and change pair', () => {
  const receive =
    'wsh(sortedmulti(2,[3442193e/48h/0h/0h/2h]xpub6E64WfdQwBGz85XhbZryr9gUGUPBgoSu5WV6tJWpzAvgAmpVpdPHkT3XYm9R5J6MeWzvLQoz4q845taC9Q28XutbptxAmg7q8QPkjvTL4oi/0/*,[bd16bee5/48h/0h/0h/2h]xpub6DwQ4gBCmJZM3TaKogP41tpjuEwnMH2nWEi3PFev37LfsWPvjZrh1GfAG8xvoDYMPWGKG1oBPMCfKpkVbJtUHRaqRdCb6X6o1e9PQTVK88a/0/*,[41d63b50/48h/0h/0h/2h]xpub6DuE9tmT2f7qUpcAK7bBvrhS1uf8x2c4paV6tdGRD1htEcueVE2xk9ynFQfQZMK7tNNfhspnFQsd6HkJnhGzkZyDVhdCvcBsf3fenyt5qde/0/*))#kj3qwa7d'
  const change =
    'wsh(sortedmulti(2,[3442193e/48h/0h/0h/2h]xpub6E64WfdQwBGz85XhbZryr9gUGUPBgoSu5WV6tJWpzAvgAmpVpdPHkT3XYm9R5J6MeWzvLQoz4q845taC9Q28XutbptxAmg7q8QPkjvTL4oi/1/*,[bd16bee5/48h/0h/0h/2h]xpub6DwQ4gBCmJZM3TaKogP41tpjuEwnMH2nWEi3PFev37LfsWPvjZrh1GfAG8xvoDYMPWGKG1oBPMCfKpkVbJtUHRaqRdCb6X6o1e9PQTVK88a/1/*,[41d63b50/48h/0h/0h/2h]xpub6DuE9tmT2f7qUpcAK7bBvrhS1uf8x2c4paV6tdGRD1htEcueVE2xk9ynFQfQZMK7tNNfhspnFQsd6HkJnhGzkZyDVhdCvcBsf3fenyt5qde/1/*))#n866smw9'
  const watch = readWatch(receive, 'wpkh')
  const pair = readWatch(`${receive}\n${change}`, 'tr')

  assert.equal(
    watch.descriptor,
    `wsh(sortedmulti(2,${COSIGNERS.map(key => `${key}/<0;1>/*`).join(',')}))`,
  )
  assert.deepEqual(
    [watch.script, watch.asked, watch.multisig, watch.keys.length],
    ['wsh-multi', false, { threshold: 2, sorted: true }, 3],
  )
  assert.equal(pair.descriptor, watch.descriptor)
  assert.equal(
    output(readWatch(watch.descriptor, 'wpkh'), 1, 1).address,
    'bc1qfkw988n9r7h5wauql5a83e7gnhw3h9pujw6r35ej5dwaqg5cw86synaqru',
  )
  assert.equal(
    readWatch(
      `sh(wsh(multi(1,${cosigner(0, '<0;1>')},${cosigner(1, '<0;1>')})))`,
      'wpkh',
    ).descriptor,
    `sh(wsh(multi(1,${COSIGNERS[0]}/<0;1>/*,${COSIGNERS[1]}/<0;1>/*)))`,
  )
})

test('a multisig descriptor it cannot watch is refused with the reason', () => {
  const keys = (chain: string) =>
    [0, 1, 2].map(index => cosigner(index, chain)).join(',')

  assert.equal(
    refusal(`wsh(sortedmulti(4,${keys('0')}))`),
    'That multisig descriptor has too many keys, or a threshold its keys cannot meet.',
  )
  assert.equal(
    refusal(`wsh(sortedmulti(0,${keys('0')}))`),
    'That multisig descriptor has too many keys, or a threshold its keys cannot meet.',
  )
  assert.equal(
    refusal(
      `wsh(sortedmulti(2,${cosigner(0, '0')},tpubD6NzVbkrYhZ4XgiXtGrdW5XDAPFCL9h7we1vwNCpn8tGbBcgfVYjXyhWo4E1xkh56hjod1RhGjxbaTLV3X4FyWuejifB9jusQ46QzG87VKp/0/*))`,
    ),
    'The keys of that multisig descriptor are for different networks.',
  )
  assert.equal(
    refusal(`wsh(sortedmulti(2,${cosigner(0, '0')},${cosigner(1, '1')}))`),
    'CoinCounter can watch an xpub, ypub or zpub, a single-key or multisig descriptor, or an address.',
  )
  assert.equal(
    refusal(
      'wsh(sortedmulti(2,[3442193e/48h/0h/0h/2h]xpub6E64WfdQwBGz85XhbZryr9gUGUPBgoSu5WV6tJWpzAvgAmpVpdPHkT3XYm9R5J6MeWzvLQoz4q845taC9Q28XutbptxAmg7q8QPkjvTL4oi/0/*,[bd16bee5/48h/0h/0h/2h]xpub6DwQ4gBCmJZM3TaKogP41tpjuEwnMH2nWEi3PFev37LfsWPvjZrh1GfAG8xvoDYMPWGKG1oBPMCfKpkVbJtUHRaqRdCb6X6o1e9PQTVK88a/0/*,[41d63b50/48h/0h/0h/2h]xpub6DuE9tmT2f7qUpcAK7bBvrhS1uf8x2c4paV6tdGRD1htEcueVE2xk9ynFQfQZMK7tNNfhspnFQsd6HkJnhGzkZyDVhdCvcBsf3fenyt5qde/0/*))#aaaaaaaa',
    ),
    'The checksum of that descriptor does not match. Copy it again from your wallet app.',
  )
  assert.equal(
    refusal(`sh(sortedmulti(2,${keys('0')})))`),
    'CoinCounter can watch an xpub, ypub or zpub, a single-key or multisig descriptor, or an address.',
  )
})
