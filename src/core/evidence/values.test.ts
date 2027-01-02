import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { halfUp, valueAt } from './values.ts'

describe('0.2: percent values', () => {
  test('the 90% value of ten values is the ninth', () => {
    expect(valueAt([10, 9, 8, 7, 6, 5, 4, 3, 2, 1], 90)).toBe(9)
  })
  test('the middle of an even number of values is the lower one', () => {
    expect(valueAt([4, 1, 3, 2], 50)).toBe(2)
  })
  test('one value is every percent value', () => {
    expect(valueAt([7], 1)).toBe(7)
    expect(valueAt([7], 100)).toBe(7)
  })
  test('numbers are sorted as numbers', () => {
    expect(valueAt([10, 9, 100], 50)).toBe(10)
  })
  test('it is always a value that occurred, and leaves the given list as it was', async () => {
    await fc.assert(
      fc.property(fc.array(fc.integer(), { minLength: 1 }), fc.integer({ min: 1, max: 100 }), (values, percent) => {
        const before = [...values]
        expect(values).toContain(valueAt(values, percent))
        expect(values).toEqual(before)
      }),
    )
  })
  test('no values are a mistake of the caller', () => {
    expect(() => valueAt([], 50)).toThrow('no values')
  })
})

describe('0.3: rounding is half up', () => {
  test.each([
    [2.5, 3],
    [2.4, 2],
    [2, 2],
    [0.5, 1],
  ])('%d becomes %d', (value, rounded) => {
    expect(halfUp(value)).toBe(rounded)
  })
})
