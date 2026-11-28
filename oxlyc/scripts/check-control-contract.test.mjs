import assert from 'node:assert/strict'
import test from 'node:test'
import { scanControlContractSource } from './check-control-contract.mjs'

const scan = (handler, attrs = '') => scanControlContractSource(`<button ${attrs} onClick={() => { ${handler} }}>Action</button>`, 'fixture.tsx')

test('native confirmation prompts are not unavailable-target guards', () => {
  assert.deepEqual(scan('if (window.confirm(`Delete ${bot.name}?`)) api.delete(bot.id)'), [])
  assert.deepEqual(scan('if (!window.confirm(`Delete ${bot.name}?`)) return; api.delete(bot.id)'), [])
  assert.deepEqual(scan('if (globalThis.confirm(`Delete ${bot.name}?`)) api.delete(bot.id)'), [])
})

test('real target guards remain detectable beside confirmation prompts', () => {
  assert.equal(scan('if (bot.id && window.confirm(`Delete ${bot.name}?`)) api.delete(bot.id)').length, 1)
  assert.equal(scan('if (window.confirm(`Delete ${bot.name}?`) && bot.id) api.delete(bot.id)').length, 1)
  assert.equal(scan('if (!bot.id || !window.confirm(`Delete ${bot.name}?`)) return; api.delete(bot.id)').length, 1)
})

test('missing-avatar guards and other predicates are still checked', () => {
  assert.equal(scan('if (!pet.spritesheetUrl) return; petFrame(pet.spritesheetUrl).then(onChange)').length, 1)
  assert.equal(scan('if (isAvailable(bot)) api.delete(bot.id)').length, 1)
  assert.deepEqual(scan('if (!pet.spritesheetUrl) return; petFrame(pet.spritesheetUrl)', 'disabled={!pet.spritesheetUrl}'), [])
  assert.deepEqual(scanControlContractSource('<button onClick={(event) => { if (event.target === event.currentTarget) onClose(event.target) }}>Close</button>', 'fixture.tsx'), [])
})

const scanConfirmation = (handler, imported = 'confirmDialog', module = '../../design/confirmDialogStore') =>
  scanControlContractSource(`import { ${imported} } from '${module}';
    <button onClick={async () => { ${handler} }}>Delete</button>`, 'fixture.tsx')

test('imported app confirmation dialogs support async confirmation and cancellation', () => {
  assert.deepEqual(scanConfirmation('if (await confirmDialog({ message: bot.name })) api.delete(bot.id)'), [])
  assert.deepEqual(scanConfirmation('if (!await confirmDialog({ message: bot.name })) return; api.delete(bot.id)'), [])
  assert.deepEqual(scanConfirmation('if (await ask({ message: bot.name })) api.delete(bot.id)', 'confirmDialog as ask', '../../design'), [])
})

test('app confirmation dialogs do not hide real target guards', () => {
  assert.equal(scanConfirmation('if (bot.id && await confirmDialog({ message: bot.name })) api.delete(bot.id)').length, 1)
  assert.equal(scanConfirmation('if (!bot.id || !await confirmDialog({ message: bot.name })) return; api.delete(bot.id)').length, 1)
  assert.equal(scanConfirmation('if (await confirmDialog({ message: bot.name }) && bot.id) api.delete(bot.id)').length, 1)
})

test('unrelated functions named confirmDialog remain checked', () => {
  assert.equal(scan('if (confirmDialog(bot)) api.delete(bot.id)').length, 1)
  assert.equal(scanConfirmation('if (await confirmDialog(bot)) api.delete(bot.id)', 'confirmDialog', './other').length, 1)
})
