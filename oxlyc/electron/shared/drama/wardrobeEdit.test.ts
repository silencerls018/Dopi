import { describe, expect, it } from 'vitest'
import { importDramaMasterTable, type DramaLibrary } from './model'
import { isWardrobeEdit, wardrobeEditPrompt } from './wardrobeEdit'

const clothing = '上身素色圆领棉质短袖居家上衣，领口与肩线松垮，前胸有轻微汗湿痕迹；下身深灰棉质运动长裤，宽松直筒版型；赤足；无配饰'
const full = '主体三视图从左到右排列。背景是纯白色，图中不要出现任何形式的字体。【左侧】正面脸部特像；【右侧】背面全身像现代冰球体育短剧写实风格。全身：深色短寸发被汗水浸湿贴住额角；' +
  clothing + '；身材高大魁梧，肩背厚实。脸部：方下颌，深褐色眼睛，鼻侧一道浅色旧疤。'
const boilerplate = '把当前人物换上这套衣服，其他都不变：'
function read(edit: Record<string, unknown>, variant = full, analysisOnly = false, previous?: DramaLibrary) {
  return importDramaMasterTable({
    roles: [{ key: 'R', name: '诺亚', type: '主角' }],
    assets: { 人物资产: [['定妆', '01', full], ['居家', '02', variant]], 场景资产: [], 道具资产: [] },
    rows: ['定妆', '居家'].map((asset, i) => ({ asset, role_key: 'R', sc: '0' + (i+1), scname: '室内', fit: asset, state: '无', scenes: [], props: [] })),
    look_edits: { 居家: { source_asset: '定妆', ...edit } },
  }, previous, analysisOnly).assets
}

describe('wardrobe edits on a character reference', () => {
  it('imports clothes, shoes, accessories and fabric condition from the legacy full-body template', () => {
    const [base, variant] = read({ edit_prompt: boilerplate + full })
    expect(wardrobeEditPrompt(base)).toBeUndefined()
    expect(base.prompt).toBe(full)
    expect(variant.prompt).toBe(clothing)
    expect(wardrobeEditPrompt(variant)).toBe(clothing)
    expect(variant.dependencies[0]).toMatchObject({ sourceId: base.id, editPrompt: clothing })
  })
  it('reads marked short edits directly, including analysis-only rows that still need writing', () => {
    const text = '红蓝条纹7号球衣，深蓝冰球短裤和白色冰鞋。'
    expect(read({ edit_kind: 'wardrobe' }, text)[1].dependencies[0]).toMatchObject({ editKind: 'wardrobe', editPrompt: text })
    const empty = read({ edit_kind: 'wardrobe' }, '', true)[1]
    expect(isWardrobeEdit(empty)).toBe(true)
    expect(wardrobeEditPrompt(empty)).toBe('')
  })
  it('prefers the specific reference edit and leaves a manually written replacement verbatim', () => {
    const [, asset] = read({ changes: '保留图1五官和发型，衣服换成7号球衣。' })
    expect(wardrobeEditPrompt(asset)).toBe('衣服换成7号球衣')
    const hand = '我指定的球衣和号码，不改这段。'
    expect(wardrobeEditPrompt({ ...asset, prompt: hand })).toBe(hand)
  })
  it('keeps real hair or makeup edits and other asset categories intact', () => {
    const edit = '上衣换成球衣，把头发染成红色，脸颊加上淤青。'
    const [, mixed] = read({ changes: edit })
    expect(wardrobeEditPrompt(mixed)).toBeUndefined()
    expect(mixed.prompt).toBe(edit)
    expect(mixed.dependencies[0].editPrompt).toBe(edit)
    expect(isWardrobeEdit({ ...mixed, category: 'prop', dependencies: [{ ...mixed.dependencies[0], editKind: 'wardrobe' }] })).toBe(false)
  })
  it('prioritizes explicit changes before an appended old portrait and keeps mixed edits intact', () => {
    const edit = '给图1中的人物换上7号球衣'
    const legacy = '，其他都不变：' + full
    expect(read({ changes: edit + legacy })[1].prompt).toBe(edit)
    const mixed = edit + '，同时把头发染红' + legacy
    const [, card] = read({ changes: mixed })
    expect(wardrobeEditPrompt(card)).toBeUndefined()
    expect(card.dependencies[0].editPrompt).toBe(edit + '，同时把头发染红')
  })
  it('retains the previously approved outfit across reimport without treating a generated portrait as a manual edit', () => {
    const change = { changes: '给图1的人物换上7号球衣' }
    const assets = read(change)
    const [, approved] = assets
    approved.prompt = approved.sourcePrompt = full
    approved.dependencies[0].editPrompt = '给图1的人物换上12号球衣'
    approved.writingProfile = { mode: 'external', source: '写词规则', fingerprint: 'p' }
    const previous: DramaLibrary = { version: 1, title: '冰球', assets, scenes: [] }
    const [, restored] = read(change, full, false, previous)
    expect(restored.prompt).toBe('给图1的人物换上12号球衣')
    expect(restored.sourcePrompt).toBe(restored.prompt)
    approved.prompt = '手动保留下来的完整要求'
    expect(read(change, full, false, previous)[1].prompt).toBe(approved.prompt)
  })
})
