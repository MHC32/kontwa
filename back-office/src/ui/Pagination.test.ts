import { pageNumbers } from './Pagination'

it('keeps the first page, the last one and the neighbours', () => {
  expect(pageNumbers(1, 3)).toEqual([1, 2, 3])
  expect(pageNumbers(1, 12)).toEqual([1, 2, 3, 4, 5, 0, 12]) // 0 is "…"
  expect(pageNumbers(6, 12)).toEqual([1, 0, 5, 6, 7, 0, 12])
  expect(pageNumbers(12, 12)).toEqual([1, 0, 8, 9, 10, 11, 12])
})
