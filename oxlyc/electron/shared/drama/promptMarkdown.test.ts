import { expect, it } from 'vitest'
import { importDramaMasterTable } from './model'
import { renderDramaPromptMarkdown } from './promptMarkdown'

it('exports the visible card names, reference image and exact multiline prompts in separate safe fences', () => {
  const library = importDramaMasterTable({
    meta: { title: '样片' },
    roles: [{ key: 'A', name: '阿青' }],
    scene_index: [{ sc: '01', scname: '街道' }, { sc: '02', scname: '办公室' }],
    rows: [{ sc: '01', scname: '街道', role_key: 'A', asset: '阿青', fit: '常服', state: '无', scenes: ['街道'], props: ['车票'] },
      { sc: '02', scname: '办公室', role_key: 'A', asset: '警服', fit: '制服', state: '无', scenes: [], props: [] }],
    assets: { 人物资产: [['阿青', '01', '灰眼睛，黑色常服。'], ['警服', '02', '给图1换上警服。']],
      场景资产: [['街道', '01', '清晨街道\n```\n保留 *号 和 <原文>']], 道具资产: [['车票', '01', '白纸红字']] },
    look_edits: { 警服: { source_asset: '阿青', edit_kind: 'wardrobe', edit_prompt: '给图1换上警服。' } },
  })
  const md = renderDramaPromptMarkdown(library)
  const variant = library.assets.find(a => a.dependencies.length)!
  const draft = { ...library, assets: [{ ...variant, prompt: '', sourcePrompt: '' }] }
  expect(renderDramaPromptMarkdown(draft)).toContain('待写词')
  const change = '```text\n保留图1人物的长相、发型、体型和构图，仅调整衣装。给图1换上警服。\n```'
  expect(renderDramaPromptMarkdown(draft)).toContain(change)
  expect(md).toContain('## 人物\n')
  expect(md).toContain('参考底图 · 阿青\n\n' + change)
  expect(md).toContain('````text\n清晨街道\n```\n保留 *号 和 <原文>\n````')
  expect(md).toContain('## 道具\n\n### 车票\n\n```text\n白纸红字\n```')
  const edited = { ...library, assets: library.assets.map(a => a.canonicalName === '阿青'
    ? { ...a, prompt: '手工确认的人物词', name: '[阿青]' } : a.canonicalName === '车票' ? { ...a, archived: true } : a) }
  const current = renderDramaPromptMarkdown(edited)
  expect(current).toContain('\\[阿青\\]')
  expect(current).toContain('```text\n手工确认的人物词\n```')
  expect(current).not.toContain('白纸红字')
  expect(current).not.toContain('灰眼睛')
})

it('exports each state once and retains manual edits plus separate negative and reference prompts', () => {
  const library = importDramaMasterTable({
    meta: { title: '状态稿' },
    roles: [{ key: 'A', name: '阿青' }],
    scene_index: [{ sc: '01', scname: '街道' }],
    rows: [{ sc: '01', scname: '街道', role_key: 'A', asset: '阿青', fit: '常服', state: '雨湿', scenes: [], props: [] }],
    assets: { 人物资产: [['阿青', '01', '原始主词\n\nNegative prompt: 原始负向']], 场景资产: [], 道具资产: [] },
    asset_versions: { 人物资产: { 阿青: { state_prompts: [
      { label: '常态', prompt: '原始主词', negativePrompt: '原始负向', editPrompt: '沿用参考图的构图' },
      { label: '雨湿 [夜]', prompt: '雨湿主词\n```\n夜间街景', negativePrompt: '不要积水盖过鞋面', editPrompt: '调整领口和袖口的水渍' },
      { label: '离场', prompt: '离场所用提示词', editPrompt: '离场所用提示词' },
    ] } } },
  })
  const [asset] = library.assets
  const beforeEdit = renderDramaPromptMarkdown(library)
  expect(beforeEdit.match(/原始主词/gu)).toHaveLength(1)
  expect(beforeEdit.match(/原始负向/gu)).toHaveLength(1)
  expect(beforeEdit.match(/离场所用提示词/gu)).toHaveLength(1)

  const edited = { ...library, assets: [{ ...asset, prompt: '手工确认的主词\n\nNegative prompt: 手工确认的负向词' }] }
  const current = renderDramaPromptMarkdown(edited)
  expect(current).toContain('#### 状态 · 常态（默认）\n\n**提示词**\n\n```text\n手工确认的主词\n\nNegative prompt: 手工确认的负向词\n```')
  expect(current).not.toContain('**负向提示词**')
  expect(current).toContain('**编辑提示词**\n\n```text\n沿用参考图的构图\n```')
  expect(current).toContain('#### 状态 · 雨湿 \\[夜\\]\n\n**提示词**\n\n````text\n雨湿主词\n```\n夜间街景\n\nNegative prompt: 不要积水盖过鞋面\n````')
  expect(current).toContain('**编辑提示词**\n\n```text\n调整领口和袖口的水渍\n```')
  expect(current).not.toMatch(/原始主词|原始负向/u)
})
