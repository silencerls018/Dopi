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
  expect(renderDramaPromptMarkdown(draft)).toContain('```text\n给图1换上警服。\n```')
  expect(md).toContain('## 人物\n')
  expect(md).toContain('参考底图 · 阿青\n\n```text\n给图1换上警服。\n```')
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
