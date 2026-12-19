import { expect, it } from 'vitest'
import { parseBareJsonObject } from './crewDeliveryNormalization'

it('accepts a bare object and normalizes the timing without rewriting the submitted prose', () => {
  const row = { schema: 'cinematography-handoff/v2', cuts: [{ duration: '2s', note: '  门外。  ' }] }
  expect(parseBareJsonObject(' ' + JSON.stringify(row) + '\n')).toEqual({
    ...row, cuts: [{ duration: 2, note: '  门外。  ' }],
  })
})

it('rejects non-objects, embedded JSON, malformed strings and conflicting director identities', () => {
  const conflict = { schema: 'crew-brief/v3', brief_id: 'a', submission: { schema: 'director-plan/v1',
    brief: { schema: 'crew-brief/v3', brief_id: 'b', cut_plan: [], prompt_plan: {} } } }
  for (const raw of [null, {}, '[]', 'true', 'text {}', '{} {}', '{broken}', JSON.stringify(conflict)]) {
    expect(parseBareJsonObject(raw)).toBeNull()
  }
})
