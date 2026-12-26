import { expect, it } from 'vitest'
import { outfitSlot, showOutfitSlot } from '../../../electron/shared/drama/outfitSlot'
import { lookRequirement } from '../../../electron/shared/drama/characterLook'
import { wardrobePrefix } from '../../../electron/shared/drama/wardrobeEdit'
import { ensureCharacterBases } from '../../../electron/shared/drama/characterBases'
import { wardrobePromptIssue } from '../../../electron/shared/drama/wardrobeContext'
import { importDramaMasterTable } from '../../../electron/shared/drama/model'
import { fillOutfitSlot, outfitEditorText, selectOutfitForDeletion } from './outfitChoiceText'

const library = importDramaMasterTable({
  roles: [{ key: 'LIN', name: '林岚', type: '主角' }], scene_index: [{ sc: '01', scname: '候车室' }],
  assets: { 人物资产: [['雨衣', '01', ''], ['换装', '01', '']], 场景资产: [], 道具资产: [] },
  rows: ['雨衣', '换装'].map(asset => ({
    asset, role_key: 'LIN', sc: '01', scname: '候车室', state: '无', scenes: [], props: [],
    fit: asset === '换装' ? '服装款式未交代，穿上高跟鞋' : asset,
  })),
  look_edits: { 换装: { source_asset: '雨衣', edit_kind: 'wardrobe', changes: '脱下外套，穿上高跟鞋', edit_prompt: '',
    outfit_suggestions: ['浅蓝色收腰长裙', '黑色西装套裙'] } },
}, undefined, true)
const look = library.assets[1]
const original = '沿用图1的角色和构图，仅调整衣装。穿高跟鞋。'
const note = showOutfitSlot(original)

it('重新打开资产库保留拆解的换装动作，不误写入空白的原始提示词', () => {
  const reopened = ensureCharacterBases(library)
  expect(reopened.assets[1]).toMatchObject({ prompt: '', sourcePrompt: '', dependencies: [{ editPrompt: '脱下外套，穿上高跟鞋' }] })
  expect(lookRequirement(reopened.assets[1], reopened.assets).text).toBe(wardrobePrefix + '脱下外套，穿上高跟鞋')
})

it('脱掉的外套不能用来补全下一套衣服，确认后保持穿脱顺序和高跟鞋', () => {
  const requirement = lookRequirement(look, library.assets)
  expect(requirement.issue).toContain('服装参考图')
  expect(look.prompt).toBe('')
  expect(requirement.text).toBe(wardrobePrefix + '脱下外套，穿上高跟鞋')
  const filled = fillOutfitSlot(requirement.text, look.outfitSuggestions![0])
  expect(filled).toBe(wardrobePrefix + '脱下外套，换上浅蓝色收腰长裙，穿上高跟鞋')
  expect(lookRequirement(look, library.assets, filled).issue).toBeUndefined()
  expect(lookRequirement(look, library.assets, undefined, true).text).toBe('脱下外套，穿上高跟鞋')
})

it('造型要求可以整句覆盖，也可以点选搭配只填入未知部分', () => {
  expect(fillOutfitSlot(original, '白色连衣裙')).toBe('沿用图1的角色和构图，仅调整衣装。换上白色连衣裙，穿高跟鞋。')
  expect(fillOutfitSlot('', '蓝色衬衫')).toBe('换上蓝色衬衫。')
  const manual = '把这个人物的帽子摘了'
  expect(lookRequirement(look, library.assets, manual)).toMatchObject({ text: manual, issue: undefined })
  expect(lookRequirement(look, library.assets, '').text).toBe('')
})

it('仅首次预填缺项，用户删掉后不补回，已知信息可自由更改', () => {
  expect(outfitEditorText('', true, false)).toBe(outfitSlot)
  expect(outfitEditorText(original, true, false)).toBe(note)
  expect(outfitEditorText(original, true, true)).toBe(original)
  expect(outfitEditorText('', true, true)).toBe('')
  expect(outfitEditorText('换上平底鞋。', false, true)).toBe('换上平底鞋。')
})

it('仅删除标记时一并去掉换上和分隔符，保留其它要求及原生撤销', () => {
  const start = note.indexOf(outfitSlot)
  const field = { value: note, selectionStart: 0, selectionEnd: 0, setSelectionRange(from: number, to: number) {
    this.selectionStart = from
    this.selectionEnd = to
  } }
  for (const key of ['Backspace', 'Delete']) {
    field.selectionStart = field.selectionEnd = key === 'Backspace' ? start + outfitSlot.length : start
    selectOutfitForDeletion(field as HTMLTextAreaElement, key)
    expect(field.value.slice(0, field.selectionStart) + field.value.slice(field.selectionEnd)).toBe(original)
  }
})

it('标记未处理时不能通过编辑、引号或负向词带入出图请求', () => {
  for (const text of [note, '请补充服装', '「请提供衣服」']) {
    expect(wardrobePromptIssue(look, text, library.assets)).toBeTruthy()
    expect(wardrobePromptIssue(look, '换上白衬衫', library.assets, text)).toBeTruthy()
  }
  expect(wardrobePromptIssue(look, '工牌上印着「林岚」', library.assets)).toBeUndefined()
})
