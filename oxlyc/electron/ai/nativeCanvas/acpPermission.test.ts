import { expect, it } from 'vitest'
import { acpPermission } from './acpPermission'

const approve = { kind: 'allow_once', optionId: 'yes' }
const decline = { kind: 'reject_once', optionId: 'skip' }
const always = { kind: 'allow_always', optionId: 'always' }
const skipped = { outcome: { outcome: 'selected', optionId: 'skip' } }

it('declines a restricted operation once even when the client offers an approval or an old handler says yes', () => {
  const choice = acpPermission([always, approve, decline], true)
  expect(choice.canRequest).toBe(false)
  expect(choice.response(true)).toEqual(skipped)
  expect(choice.response()).toEqual(skipped)
})

it('prefers skipping a step over cancelling a reply when the only approval would be permanent', () => {
  const choice = acpPermission([always, decline], false)
  expect(choice.canRequest).toBe(false)
  expect(choice.response()).toEqual(skipped)
})

it('does not change ordinary one-time choices', () => {
  const choice = acpPermission([always, approve, decline], false)
  expect(choice.canRequest).toBe(true)
  expect(choice.response(true)).toEqual({ outcome: { outcome: 'selected', optionId: 'yes' } })
  expect(choice.response(false)).toEqual(skipped)
})

it('does not select ambiguous, malformed or persistent options', () => {
  for (const options of [null, [null, always], [approve, { ...decline, optionId: 'yes' }], [{ ...decline, optionId: '' }]]) {
    const choice = acpPermission(options, false)
    expect(choice.canRequest).toBe(false)
    expect(choice.response()).toEqual({ outcome: { outcome: 'cancelled' } })
  }
})
