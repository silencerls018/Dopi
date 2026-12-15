import { afterEach, expect, it, vi } from 'vitest'
import { learnToCatch } from './petPractice'

const key = 'oxlyc.canvas-pet.catch.v1'
afterEach(() => vi.unstubAllGlobals())

function fixture(value = '') {
  const values = new Map([[key, value]])
  const setItem = vi.fn((name: string, next: string) => values.set(name, next))
  vi.stubGlobal('window', { localStorage: { getItem: (name: string) => values.get(name), setItem } })
  return { setItem, values }
}

it('steadies her footing and remembers a capped practice count without saving any cards', () => {
  const { values, setItem } = fixture()
  expect(Array.from({ length: 8 }, learnToCatch)).toEqual(['first', 'balance', 'steady', 'steady', 'steady', 'cart', 'cart', 'cart'])
  expect(setItem).toHaveBeenCalledTimes(6)
  expect(values).toEqual(new Map([[key, '6']]))
})

it.each(['bad', '-1', '3.4', '7', 'Infinity'])('recovers from invalid progress %s', raw => {
  const { values } = fixture(raw)
  expect(learnToCatch()).toBe('first')
  expect(values.get(key)).toBe('1')
})

it('keeps practising in memory on a full device and resumes saving once possible', () => {
  const { setItem, values } = fixture('3')
  setItem.mockImplementationOnce(() => { throw new Error('full') })
  expect(learnToCatch()).toBe('steady')
  expect(values.get(key)).toBe('3')
  expect(learnToCatch()).toBe('steady')
  expect(values.get(key)).toBe('5')
  expect(learnToCatch()).toBe('cart')
})
