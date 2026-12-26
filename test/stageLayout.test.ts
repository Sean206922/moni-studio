import { expect, test } from 'vitest'
import { columnsFor, rowLengths, shared } from '../src/stageLayout'

test('the columns go by the tracks and the room, or by what the user wants', () => {
  expect([1, 2, 4, 7, 12].map((n) => columnsFor(n, 1600, 0))).toEqual([1, 2, 2, 3, 4])
  expect(columnsFor(7, 700, 0)).toBe(2)
  expect(columnsFor(7, 200, 0)).toBe(1)
  expect(columnsFor(7, 700, 5)).toBe(5)
  expect(columnsFor(3, 1600, 6)).toBe(3)
})

test('rows are as even as possible', () => {
  expect(rowLengths(7, 3)).toEqual([3, 2, 2])
  expect(rowLengths(7, 4)).toEqual([4, 3])
  expect(rowLengths(6, 6)).toEqual([6])
  expect(rowLengths(0, 1)).toEqual([])
})

test('only two neighbours change when the line between them moves', () => {
  expect(shared([1, 1, 1], 1, 0.75)).toEqual([1, 1.5, 0.5])
})
