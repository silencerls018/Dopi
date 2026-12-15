import { expect, it, vi } from 'vitest'
import { readUserShotModelChoices, shotBlockingChoicesForModel } from './shotBlockingModelChoice'
import { canvasChoicePrompt } from '../../src/workbench/generationCanvas/agent/canvasChatMessages'

const primary = {vendor:'studio/one west', vendorName:'北方 / Studio', modelKey:'new model/V2',
  label:'Ink, Paper，Plus', imageTaskKinds:['text_to_image']}
const shorter = {...primary, modelKey:'ink', label:'Ink'}
const edit = {vendor:'other', vendorName:'另一家', modelKey:'i2i/v1', label:'铅笔', imageTaskKinds:['image_edit']}
const primaryID = {vendor:primary.vendor,modelKey:primary.modelKey}
const editID = {vendor:edit.vendor,modelKey:edit.modelKey}
const rows = () => [shorter, primary, edit]

it('decodes a clicked canvas question value with punctuation and slashes, ignoring models in the question', () => {
  const canonical=shotBlockingChoicesForModel(primary)
  expect(Object.keys(canonical)).toEqual(['initial'])
  expect(canonical.initial).toContain('[studio%2Fone%20west/new%20model%2FV2]')
  const question='已经选了“改图用铅笔”，首图想用哪一个？'
  const load=vi.fn(rows)
  expect(readUserShotModelChoices(canvasChoicePrompt(question,canonical.initial!),load)).toEqual({initial:primaryID})
  expect(readUserShotModelChoices('关于“改图用铅笔，还是首图用 Ink？”：先不选',load)).toEqual({})
  const nested=shotBlockingChoicesForModel({...edit,label:'本色“甲”：A'})
  expect(readUserShotModelChoices(canvasChoicePrompt(question,nested.edit!),load)).toEqual({edit:editID})
  expect(load).not.toHaveBeenCalled()
})

it('offers only applicable stages and never creates a choice from a missing capability', () => {
  expect(Object.keys(shotBlockingChoicesForModel(edit))).toEqual(['edit'])
  expect(shotBlockingChoicesForModel({...edit,imageTaskKinds:undefined})).toEqual({})
  expect(Object.keys(shotBlockingChoicesForModel({...edit,imageTaskKinds:['image_edit','text_to_image']}))).toEqual(['initial','edit'])
})

it('recognizes a full display name with commas before a shorter model and reads an independent second phase', () => {
  expect(readUserShotModelChoices('请首图用 Ink, Paper，Plus，改图换成铅笔。',rows)).toEqual({initial:primaryID,edit:editID})
  expect(readUserShotModelChoices('首图用“Ink, Paper，Plus”',rows)).toEqual({initial:primaryID})
  expect(readUserShotModelChoices('首图用 studio/one west/new model/V2',rows)).toEqual({initial:primaryID})
  expect(readUserShotModelChoices('垫图改用 other/i2i/v1',rows)).toEqual({edit:editID})
})

it('requires a unique identity in the selected phase and lets the user disambiguate by exact vendor/modelKey', () => {
  const duplicate={...edit,vendor:'another',vendorName:'另一家'}
  const models=()=>[edit,duplicate]
  for (const label of ['铅笔','i2i/v1','另一家 · 铅笔']) expect(readUserShotModelChoices('改图选'+label,models)).toEqual({})
  expect(readUserShotModelChoices('改图选another/i2i/v1',models)).toEqual({edit:{vendor:'another',modelKey:'i2i/v1'}})
  expect(readUserShotModelChoices('首图用other/i2i/v1',models)).toEqual({})
})

it('does not persist questions, examples, negatives, or a choice the user has only mentioned', () => {
  for (const text of ['改图选铅笔吗？','只问一下，改图用铅笔','能不能帮我看看，改图用铅笔？','首图用 Ink，改图用铅笔可以吗？',
    '举个例子，改图选铅笔。','请先别保存，改图用铅笔。','别把改图换成铅笔','首图不要用 Ink','关于“首图用 Ink”：暂时保留']) {
    expect(readUserShotModelChoices(text,rows),text).toEqual({})
  }
  expect(readUserShotModelChoices('首图不变，只把改图换成铅笔。',rows)).toEqual({edit:editID})
  expect(readUserShotModelChoices('首图有哪些能选？改图换成铅笔。',rows)).toEqual({edit:editID})
  expect(readUserShotModelChoices('首图用 Ink, Paper，Plus，改图照旧。',rows)).toEqual({initial:primaryID})
  expect(readUserShotModelChoices('改图模型改成铅笔，接着生成。',rows)).toEqual({edit:editID})
  const example=shotBlockingChoicesForModel(edit).edit
  expect(readUserShotModelChoices('不要记住以下选项：\n'+example,rows)).toEqual({})
  expect(readUserShotModelChoices('这段设置是什么意思？\n```\n'+example+'\n```',rows)).toEqual({})
})
