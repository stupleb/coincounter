import assert from 'node:assert/strict'
import { test } from 'node:test'
import { costBasis } from '../../shared/cost.ts'

test('rises count as bought and falls as sold, at the average cost, at each day’s price', () => {
  assert.deepEqual(costBasis([1e8, 1e8, 2e8, 1.5e8], [100, null, 300, 400]), {
    cost: 300,
    average: 200,
    value: 600,
    gain: 300,
    realized: 100,
  })
})

test('a day without a price takes the last one known, or the first one for days before it', () => {
  assert.deepEqual(costBasis([0, 1e8, 1e8], [null, null, 250]), {
    cost: 250,
    average: 250,
    value: 250,
    gain: 0,
    realized: 0,
  })
  assert.equal(costBasis([1e8], [null]), null)
})

test('selling everything leaves no cost, only the realized gain', () => {
  assert.deepEqual(costBasis([2e8, 0], [100, 50]), {
    cost: 0,
    average: 0,
    value: 0,
    gain: 0,
    realized: -100,
  })
})
