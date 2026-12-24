import { expect, it } from 'vitest'
import { nodeContact, petContact } from './plasmaInteraction'

const sample = { edge: 'a-b', source: 'a', target: 'b', x: 135, y: 80 }
const a = { id: 'a', left: 0, top: 10, right: 100, bottom: 125 }
const c = { id: 'c', left: 110, top: 150, right: 330, bottom: 310 }

it('branches to an unrelated surface before the connected socket', () => {
  expect(nodeContact([sample], [a, c], 1)).toMatchObject({ id: 'c', to: { x: 135, y: 150 } })
  expect(nodeContact([sample], [a], -1)).toMatchObject({ id: 'a', to: { x: 100, y: 56 } })
  expect(nodeContact([{ ...sample, x: 600 }], [a, c], 1)).toBeUndefined()
  expect(nodeContact([{ ...sample, x: 25 }], [a], 1)).toBeUndefined()
})

it('sparks only when Ranran is within range', () => {
  const actor = { x: 395, y: 70 }
  const other = { ...sample, x: 200 }
  expect(petContact([sample], actor, 190)).toBeUndefined()
  expect(petContact([sample, other], actor, 190)?.from).toEqual(other)
})

it('targets the edge of the smaller garden kitten only within reach', () => {
  const kitten = { x: 230, y: 92 }
  expect(petContact([sample], kitten, 55, 'cat')).toBeUndefined()
  expect(petContact([sample], kitten, 100, 'cat')).toEqual({
    kind: 'cat', from: sample, to: { x: 213, y: 88 },
  })
})
