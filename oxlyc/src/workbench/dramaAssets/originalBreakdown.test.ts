import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { unzipSync } from 'fflate'
import { renderOriginalMasterTable } from '../../../electron/dramaAssets/originalSkill'
import { importDramaMasterTable } from './model'
import { createBreakdownDraft, replaceBreakdownRaw, retryLastBreakdownUnit, runOriginalBreakdown,
  type BreakdownDraft, type OriginalSkillMaterials } from './originalBreakdown'
import { splitBreakdownUnits, withLocationHeadings } from './originalBreakdownUnits'
import { resolveDramaPromptSelection } from './promptSkillSelection'
import { applyPromptChangesToRaw } from './promptRewrite'

const materials: OriginalSkillMaterials = {
  name: 'drama-master-table', version: '1.7.0', sha256: 'example-skill-hash', instructions: '原版技能正文',
  references: [{ path: 'references/04-editing-rules.md', text: '原版连戏判断规则' }],
}
const firstText = 'SC01 候车室 夜 内\n钟声响起。'
const secondText = 'SC02 候车室 夜 内\n钟停在十点。'
const script = firstText + '\n\n' + secondText
function part(id: string, quote: string, asset?: string[]) {
  return {
    meta: { title: '末班车', style: '写实', source: '末班车.txt' }, roles: [], rows: [],
    assets: { 人物资产: [], 场景资产: [], 道具资产: asset ? [asset] : [] },
    scene_index: [{ sc: id, scname: '候车室', props: ['圆钟'] }], source_check: { [id]: [{ quote, props: ['圆钟'] }] },
  }
}
const promptRules = '用用户指定的中文水彩写法'
const first = () => part('01', '钟声响起。', ['圆钟', '场次 01', '纸上的水彩圆钟'])
const second = () => part('02', '钟停在十点。')
const checkpoint = () => vi.fn(async (_draft: BreakdownDraft) => {})

describe('原技能分段拆解', () => {
  it('清点借衣时只提供当前片段能明确辨认的角色穿着，不复制台词或混淆同名角色', async () => {
    const raw = { ...first(), roles: [{ key: 'a', name: '程朗·林' }, { key: 'b', name: '林岚' }, { key: 'c', name: '林岚·陈' }],
      rows: [{ role_key: 'a', sc: '01', asset: '工装', fit: '浅蓝工装衬衫', quote: '未授权的长段台词' },
        { role_key: 'b', sc: '01', asset: '造型一', fit: '暗红大衣' }, { role_key: 'c', sc: '01', asset: '造型二', fit: '金色礼服' }] }
    const request = async (text: string) => {
      const draft = createBreakdownDraft({ script: 'SC02 工场\n' + text, materials, workflow: 'per-asset' })
      const generate = vi.fn(async (_message: string) => { throw new Error('暂停') })
      await expect(runOriginalBreakdown({ draft: { ...draft, raw }, materials, generatePrompt: generate, onCheckpoint: checkpoint() })).rejects.toThrow('暂停')
      return generate.mock.calls[0][0]
    }
    const borrowed = await request('林岚披上程朗的工装衬衫。')
    expect(borrowed).toContain('浅蓝工装衬衫')
    expect(borrowed).not.toMatch(/暗红大衣|金色礼服|未授权的长段台词/u)
    expect(await request('程朗·林端起咖啡。')).not.toContain('浅蓝工装衬衫')
  })

  it('补齐超长单场的最后一页后，才按原场号保存带页尾摘句的工作稿', async () => {
    const opening = '候车室的灯亮了。'
    const evidence = '末班车开走后，墙上的圆钟停在零点。'
    const scene = 'SC37 候车室 夜 内\n' + opening + '\n' + '旅客静静地等待。'.repeat(1100) + '\n' + evidence
    const draft = createBreakdownDraft({ script: scene, materials })
    expect(draft.units.map(unit => unit.text)).toEqual([scene])
    const saved = checkpoint()
    const early = part('37', opening, ['圆钟', '场次 37', '候车室的旧圆钟'])
    const final = part('37', evidence, ['圆钟', '场次 37', '指针停在零点的圆钟'])
    const generate = vi.fn(async (message: string) => {
      expect(saved).not.toHaveBeenCalled()
      if (!message.includes(evidence)) {
        expect(message).toContain('SC37 候车室 夜 内')
        return JSON.stringify(early)
      }
      const page = JSON.parse(message.split('\n').find(line => line.startsWith('{"path":"source/current.txt"'))!)
      expect(page).toMatchObject({ offset: 8000, complete: true, text: scene.slice(8000) })
      return JSON.stringify(final)
    })

    const result = await runOriginalBreakdown({ draft, materials, generatePrompt: generate, onCheckpoint: saved })
    expect(generate).toHaveBeenCalledTimes(2)
    expect(saved).toHaveBeenCalledTimes(1)
    expect(saved).toHaveBeenCalledWith(result)
    expect(result.completed).toBe(1)
    expect(result.raw?.scene_index).toMatchObject([{ sc: '37' }])
    expect(result.raw?.source_check).toMatchObject({ '37': [{ quote: evidence }] })
  })

  it('恢复最后一项已返回的分状态写词，各状态单独保存，前面的交付保持原文', async () => {
    const draft = createBreakdownDraft({ script: firstText, materials, promptRules, workflow: 'per-asset' })
    const raw = part('01', '钟声响起。', ['圆钟', '场次 01', '已确认的圆钟提示词'])
    raw.assets.道具资产.push(['招聘广告', '场次 01', ''])
    const key = JSON.stringify(['道具资产', '招聘广告'])
    const reply = '**状态一：折叠**\nFINAL PROMPT\nfolded paper\nNEGATIVE PROMPT\nflat paper\n\n**状态二：展开**\nFINAL PROMPT\nunfolded sheet\nNEGATIVE PROMPT\ncreased edges'
    const resumed = { ...draft, completed: draft.units.length, raw, assetWriting: { completed: 1, total: 2 }, suggestedPrompts: { [key]: reply } }
    const generate = vi.fn(async () => { throw new Error('unexpected model request') })
    const finished = await runOriginalBreakdown({ draft: resumed, materials, generatePrompt: generate, onCheckpoint: checkpoint() })
    expect(generate).not.toHaveBeenCalled()
    expect(finished.assetWriting?.completed).toBe(2)
    expect(finished.suggestedPrompts).toBeUndefined()
    const [clock, ad] = importDramaMasterTable(finished.raw).assets
    expect(clock.prompt).toBe(raw.assets.道具资产[0][2])
    expect(ad.prompt).toBe('folded paper\nNEGATIVE PROMPT\nflat paper')
    expect(ad.statePrompts).toEqual([{ label: '折叠', prompt: 'folded paper\nNEGATIVE PROMPT\nflat paper' },
      { label: '展开', prompt: 'unfolded sheet\nNEGATIVE PROMPT\ncreased edges' }])
    const single = applyPromptChangesToRaw(finished.raw!, [{ asset: ad, prompt: 'new single prompt' }],
      { mode: 'builtin', source: 'test', fingerprint: 'test' })
    expect(importDramaMasterTable(single).assets[1].statePrompts).toBeUndefined()
  })

  it('保存未通过格式校验的单项回复，重试时带上实际反馈', async () => {
    const draft = createBreakdownDraft({ script: firstText, materials, promptRules, workflow: 'per-asset' })
    const raw = part('01', '钟声响起。', ['圆钟', '场次 01', ''])
    let saved: BreakdownDraft = { ...draft, completed: draft.units.length, raw, assetWriting: { completed: 0, total: 1 } }
    const onCheckpoint = (next: BreakdownDraft) => { saved = next }
    const invalid = 'FINAL PROMPT\nfirst clock\nFINAL PROMPT\nother clock'
    await expect(runOriginalBreakdown({ draft: saved, materials, generatePrompt: async () => invalid, onCheckpoint })).rejects.toThrow('第 1/1 项')
    expect(Object.values(saved.suggestedPrompts!)).toEqual([invalid])
    const generate = vi.fn(async (_prompt: string) => 'FINAL PROMPT\nclock face')
    const result = await runOriginalBreakdown({ draft: saved, materials, generatePrompt: generate, onCheckpoint })
    expect(generate.mock.calls[0][0]).toContain('上次交付的格式需要修正')
    expect(result.lastError).toBeUndefined()
    expect(result.suggestedPrompts).toBeUndefined()
  })

  it('rechecks a completed legacy segment against numbered location headings without rewriting the assets', async () => {
    const original = unzipSync(readFileSync('resources/drama-master-table/drama-master-table.zip'))
    const read = (ext: string) => Buffer.from(original['drama-master-table/assets/example/末班车.' + ext]).toString('utf8')
    const raw = JSON.parse(read('json'))
    const replaceSceneHeading = (text: string) => text.replace(/^SC(\d+)\s+/gmu, '$1　外景　')
    const source = replaceSceneHeading(read('txt'))
    for (const quotes of Object.values(raw.source_check) as {quote:string}[][]) {
      for (const entry of quotes) entry.quote = replaceSceneHeading(entry.quote)
    }
    const draft = createBreakdownDraft({script:source, materials})
    expect(draft.units).toHaveLength(4)
    const legacy = { ...draft, units:splitBreakdownUnits(source, false), completed:1, raw, lastError:'原文未找到项目场次 01' }
    expect(legacy.units).toHaveLength(1)
    const generatePrompt = vi.fn()
    const final = await runOriginalBreakdown({draft:legacy, materials, generatePrompt, onCheckpoint:checkpoint(),
      validate:async (value, script) => { expect((await renderOriginalMasterTable(value, script)).sourceChecked).toBe(true) } })
    expect(final.lastError).toBeUndefined()
    expect(final.raw?.assets).toEqual(raw.assets)
    expect(final.raw?.scene_index).toMatchObject(raw.scene_index.map((s: {sc:string}) => ({sc:s.sc, source_heading:expect.stringContaining(s.sc + '　外景　')})))
    expect(generatePrompt).not.toHaveBeenCalled()
  })
  it('preserves packed episode numbers and rejects unmatched or ambiguous bare headings', () => {
    const packed = {scene_index:[{sc:'27-1'}]}
    expect(withLocationHeadings(packed, '271 外景 城墙')).toBe(packed)
    const raw = {scene_index:[{sc:'01'}]}
    expect(() => withLocationHeadings(raw, '01 外景 森林\n02 内景 客房')).toThrow('漏列')
    expect(() => withLocationHeadings(raw, '01 外景 森林\n01 内景 客房')).toThrow('重复')
    const markdown = '**01　外景　森林**'
    expect(withLocationHeadings(raw, markdown).scene_index).toEqual([{sc:'01',source_heading:markdown}])
    expect(splitBreakdownUnits(markdown)[0].label).toBe(markdown)
  })
  it('restores the boundary between consecutive Chinese sentences without accepting changed words', async () => {
    const heading = '01　外景　候车室　夜'
    const source = heading + '\n钟声响起。\n\n钟停在十点。'
    const raw = first()
    raw.source_check['01'][0].quote = '钟声响起。钟停在十点。'
    const initial = createBreakdownDraft({ script: source, materials, promptRules })
    const saved = await runOriginalBreakdown({ draft: initial, materials, generatePrompt: async () => JSON.stringify(raw), onCheckpoint: checkpoint() })
    expect(saved.raw?.source_check).toMatchObject({ '01': [{ quote: '钟声响起。 钟停在十点。' }] })
    raw.source_check['01'][0].quote = '钟声响起。钟停在九点。'
    await expect(runOriginalBreakdown({ draft: initial, materials, generatePrompt: async () => JSON.stringify(raw), onCheckpoint: checkpoint() })).rejects.toThrow('找不到第 01 场摘句')
  })
  it('keeps a long rejected delivery and accepts the corrected segment offline with the source typography', async () => {
    const line = '“Don’t move. Stay with me!”'
    let saved = createBreakdownDraft({ script: firstText + '\n' + line, materials })
    const store = async (value: BreakdownDraft) => { saved = structuredClone(value) }
    const raw = first()
    raw.assets.道具资产[0][2] = '完整提示词'.repeat(8000)
    raw.source_check['01'][0].quote = '不存在的台词'
    const delivered = JSON.stringify(raw)
    await expect(runOriginalBreakdown({ draft: saved, materials, generatePrompt: async () => delivered, onCheckpoint: store })).rejects.toThrow('找不到')
    expect(saved.rejectedReply?.text).toBe(delivered)
    raw.source_check['01'][0].quote = '"Don\'t move. Stay with me!"'
    saved.rejectedReply!.text = JSON.stringify(raw)
    const generate = vi.fn()
    const final = await runOriginalBreakdown({ draft: saved, materials, generatePrompt: generate, onCheckpoint: store })
    expect(generate).not.toHaveBeenCalled()
    expect(final.raw?.source_check).toMatchObject({ '01': [{ quote: line }] })
  })
  it('accepts a single complete JSON block surrounded by MiniMax delivery notes', async () => {
    const draft = createBreakdownDraft({ script: firstText, materials })
    const block = '```json\r\n' + JSON.stringify(first(), null, 2) + '\r\n```'
    const run = (reply: string) => runOriginalBreakdown({ draft, materials, generatePrompt: async () => reply, onCheckpoint: checkpoint() })
    await expect(run('已保存到 `segment.json`。\r\n' + block + '\r\n本段工作稿已完成。')).resolves.toMatchObject({ completed: 1 })
    await expect(run('```json' + JSON.stringify(first()) + '```')).resolves.toMatchObject({ completed: 1 })
    await expect(run(block + '\n修订版本：\n' + block)).rejects.toThrow('唯一完整')
    await expect(run('已生成：\n' + block.slice(0, -3))).rejects.toThrow('唯一完整')
  })
  it('applies pasted rules first even when a writing Skill is missing and the table has image references', async () => {
    const bound = { ...materials, promptSource: '包内材料', packagePrompt: '默认的构图规范', packageFingerprint: 'e'.repeat(64),
      promptAttachments: [{ id: 'package-image', kind: 'image' as const, url: 'oxlyc-local://asset/placeholder',
        fileName: '默认.png', contentType: 'image/png' }] }
    const selection = await resolveDramaPromptSelection(bound, '  ' + promptRules + '  ', 'user:removed', 'project')
    expect(selection.promptRules).toBe(promptRules)
    expect(selection.materials.packagePrompt).toBeUndefined()
    expect(selection.materials.promptAttachments).toBeUndefined()
    expect(selection.promptSkillId).toBeUndefined()
    const fallback = await resolveDramaPromptSelection(bound, '  ', '', 'project')
    expect(fallback.materials).toEqual(bound)
    expect(fallback.promptRules).toBe(bound.packagePrompt)
  })
  it('requires the same writing package to resume even if only an example image changed', async () => {
    const selected = { ...materials, selectedPromptSkill: { name: '剧照写词', fingerprint: 'b'.repeat(64), promptSkillId: 'user:cinema' } }
    const draft = createBreakdownDraft({ script: firstText, materials: selected, promptRules })
    const changed = { ...selected, selectedPromptSkill: { ...selected.selectedPromptSkill, fingerprint: 'a'.repeat(64) } }
    const generate = vi.fn(async () => JSON.stringify(first()))
    await expect(runOriginalBreakdown({ draft, materials: changed, generatePrompt: generate, onCheckpoint: checkpoint() }))
      .rejects.toThrow('不一致')
    expect(generate).not.toHaveBeenCalled()
    const complete = await runOriginalBreakdown({ draft, materials: selected, generatePrompt: generate, onCheckpoint: checkpoint() })
    expect(complete.raw?.meta).toMatchObject({ prompt_profile: { mode: 'external', source: '剧照写词', promptSkillId: 'user:cinema' } })
  })
  it('attributes package rules to the source package and provides the approved continuity notes to the assistant', async () => {
    const bound = { ...materials, packagePrompt: '使用冷蓝色调', packageFingerprint: 'e'.repeat(64),
      continuity: '圆钟的定稿为钟面.png',
      references: [...materials.references, { path: 'references/03-prompt-rules.md', text: '仅在未指定外部规则时采用的默认文风' }] }
    const draft = createBreakdownDraft({ script: firstText, materials: bound, promptRules: bound.packagePrompt })
    const generate = vi.fn(async (_prompt: string) => JSON.stringify(first()))
      .mockResolvedValueOnce('{"readBreakdownResource":"project/continuity.txt"}')
    const result = await runOriginalBreakdown({ draft, materials: bound, generatePrompt: generate, onCheckpoint: checkpoint() })
    expect(generate.mock.calls[0][0]).not.toContain(bound.continuity)
    expect(generate.mock.calls[1][0]).toContain(bound.continuity)
    expect(generate.mock.calls[0][0]).not.toContain('仅在未指定外部规则时采用的默认文风')
    expect(result.raw?.meta).toMatchObject({ prompt_profile: { mode: 'external', source: 'prompt-skill', fingerprint: bound.packageFingerprint } })
    const override = createBreakdownDraft({ script: firstText, materials: bound, promptRules })
    const requested = await runOriginalBreakdown({ draft: override, materials: bound, generatePrompt: generate, onCheckpoint: checkpoint() })
    expect(requested.raw?.meta).toMatchObject({ prompt_profile: { mode: 'external', source: '本次写词规则', fingerprint: expect.not.stringMatching(/^e+$/) } })
    expect(generate.mock.calls[2][0]).not.toContain(bound.packagePrompt)
    expect(generate.mock.calls[2][0]).toContain('按用户模板保留完整成品正文，另在 edit_prompt')
    expect(generate.mock.calls[2][0]).not.toContain('同一句换装指令')
  })
  it('extends the original synthetic 20-scene legacy work draft without duplicating a reused prop or losing prompts', async () => {
    const zip = unzipSync(readFileSync('resources/drama-master-table/drama-master-table.zip'))
    const raw = JSON.parse(Buffer.from(zip['drama-master-table/assets/example/legacy-synthetic.json']).toString('utf8'))
    const old = importDramaMasterTable(raw)
    const prop = old.assets.find(a => a.category === 'prop')!
    const quote = '大厅中只剩' + prop.canonicalName + '。'
    const text = 'SC21 展馆 夜 内\n' + quote
    const delta = part('21', quote)
    delta.scene_index[0].props = [prop.canonicalName]
    delta.source_check['21'][0].props = [prop.canonicalName]
    const draft = createBreakdownDraft({ script: text, materials, previousRaw: raw })
    const final = await runOriginalBreakdown({ draft, materials, generatePrompt: async () => JSON.stringify(delta), onCheckpoint: checkpoint() })
    const merged = importDramaMasterTable(final.raw, old)
    expect([old.scenes.length, merged.scenes.length, merged.assets.length]).toEqual([20,21,60])
    expect(merged.assets.find(a => a.id === prop.id)?.usages.some(u => u.sceneId === '21')).toBe(true)
    expect(merged.assets.map(a => a.prompt)).toEqual(old.assets.map(a => a.prompt))
    expect((await renderOriginalMasterTable(final.raw)).sourceChecked).toBe(false)
  })
  it('preserves every original character and associates numbered scenes with the correct episode', () => {
    const text = '《项目》\r\n# 第十二集\r\n**SCENE 04A 值班室**\r\n值班。\r\n第十三集\n1-01 车站 夜 外\n熄灯。\n'
    const units = splitBreakdownUnits(text)
    expect(units.map(u => u.text).join('')).toBe(text)
    expect(units.map(u => u.episode)).toEqual(['第十二集', '第十三集'])
    expect(units[0].text).toContain('《项目》')
    expect(units[1].label).toBe('1-01 车站 夜 外')
    expect(splitBreakdownUnits('第一集\n没有场号\n第二集\n另一集\n').map(u => u.label)).toEqual(['第一集', '第二集'])
  })
  it('passes original materials and selected rules, resumes from the last accepted scene, then checks the combined script', async () => {
    const draft = createBreakdownDraft({ script, materials, promptRules })
    let saved = draft
    const store = async (d: BreakdownDraft) => { saved = structuredClone(d) }
    const generate = vi.fn().mockResolvedValueOnce('{"readBreakdownResource":"references/04-editing-rules.md"}')
      .mockResolvedValueOnce(JSON.stringify(first())).mockRejectedValueOnce(new Error('断网'))
    await expect(runOriginalBreakdown({ draft, materials, generatePrompt: generate, onCheckpoint: store })).rejects.toThrow('断网')
    expect(generate.mock.calls[0][0]).not.toContain('原版连戏判断规则')
    expect(generate.mock.calls[1][0]).toContain('原版连戏判断规则')
    expect(generate.mock.calls[0][0]).toEqual(expect.stringContaining(promptRules))
    expect(generate.mock.calls[0][0]).toContain('借衣仍用穿衣者本人的底图')
    expect(generate.mock.calls[0][0]).toContain('实际参考图编号')
    expect(generate.mock.calls[0][0]).not.toContain('钟停在十点。')
    expect(saved.completed).toBe(1)
    expect(saved.lastError).toBe('断网')
    const resumed = vi.fn(async (_prompt: string) => JSON.stringify(second()))
      .mockResolvedValueOnce('{"readBreakdownResource":"project/assets-prop.json"}')
    const validate = vi.fn()
    const final = await runOriginalBreakdown({ draft: saved, materials, generatePrompt: resumed, onCheckpoint: store, validate })
    expect(resumed).toHaveBeenCalledTimes(2)
    expect(resumed.mock.calls[0][0]).not.toContain('纸上的水彩圆钟')
    expect(resumed.mock.calls[1][0]).toContain('圆钟')
    expect(final.completed).toBe(2)
    expect(final.raw?.assets).toMatchObject({ 道具资产: [['圆钟', '场次 01；场次 02', '纸上的水彩圆钟']] })
    expect(final.raw?.meta).toMatchObject({ prompt_profile: { mode: 'external', fingerprint: expect.stringMatching(/^[a-f\d]{64}$/u) } })
    expect(validate).toHaveBeenCalledWith(final.raw, script, 'all')
    expect(retryLastBreakdownUnit(final).completed).toBe(1)
    expect((retryLastBreakdownUnit(final).raw?.scene_index as unknown[])).toHaveLength(1)
  })
  it('includes the rejected answer for a stateless retry and retires it after acceptance', async () => {
    let saved = createBreakdownDraft({ script: firstText, materials })
    const store = async (next: BreakdownDraft) => { saved = structuredClone(next) }
    const rejected = '{"unfinished":"old-work"'
    await expect(runOriginalBreakdown({ draft: saved, materials, generatePrompt: async () => rejected, onCheckpoint: store })).rejects.toThrow('JSON')
    const retry = vi.fn(async (_prompt: string) => JSON.stringify(first()))
    await expect(runOriginalBreakdown({ draft: saved, materials, generatePrompt: retry, onCheckpoint: store })).rejects.toThrow('JSON')
    expect(retry).not.toHaveBeenCalled()
    await runOriginalBreakdown({ draft: saved, materials, regenerateRejected: true, generatePrompt: retry, onCheckpoint: store })
    expect(retry.mock.calls[0][0]).toContain(rejected)
    expect(retry.mock.calls[0][0]).toContain(firstText)
    expect(saved.rejectedReply).toBeUndefined()
  })

  it('keeps the last validation feedback across a disconnected or paused retry', async () => {
    let saved = createBreakdownDraft({ script: firstText, materials })
    const store = async (next: BreakdownDraft) => { saved = structuredClone(next) }
    const run = (generatePrompt: (prompt: string) => Promise<string>, signal?: AbortSignal) =>
      runOriginalBreakdown({ draft: saved, materials, generatePrompt, signal, regenerateRejected: true, nativeThreadId: () => 'same-chat', onCheckpoint: store })
    await expect(run(async () => '')).rejects.toThrow('没有收到工作稿正文')
    await expect(run(async () => '{"incomplete":')).rejects.toThrow('工作稿 JSON')
    const rejected = structuredClone(saved)
    await expect(run(async () => { throw new Error('连接中断') })).rejects.toThrow('连接中断')
    expect(saved).toEqual(rejected)
    const pause = new AbortController()
    await expect(run(async () => { pause.abort(); throw pause.signal.reason }, pause.signal)).rejects.toThrow('已暂停')
    expect(saved).toEqual(rejected)
    const retry = vi.fn(async (_prompt: string) => JSON.stringify(first()))
    await run(retry)
    expect(retry.mock.calls[0][0]).toContain(rejected.lastError)
    expect(saved.completed).toBe(1)
  })

  it('preserves historical data and reports differing suggestions; old projects without evidence keep actual new quotes', async () => {
    const old = { ...first(), source_check: undefined, customHistory: '保留' }
    const draft = createBreakdownDraft({ script: secondText, previousRaw: old, materials, promptRules })
    const newPart = second()
    newPart.assets.道具资产.push(['圆钟', '场次 02', '模型提出改成金属圆钟'], ['玻璃窗', '制作参考', '水彩玻璃窗'])
    const final = await runOriginalBreakdown({ draft, materials, generatePrompt: async () => JSON.stringify(newPart), onCheckpoint: checkpoint() })
    expect(draft.raw).toEqual(old)
    expect(final.raw?.customHistory).toBe('保留')
    expect(final.sourceCoverage).toBe('supplement-only')
    expect(final.combinedScript).toBe(secondText)
    expect(final.raw?.source_check).toBeUndefined()
    expect(final.raw?.dopi_partial_source_check).toHaveProperty('02')
    expect(final.raw?.assets).toMatchObject({ 道具资产: [['圆钟', '场次 01；场次 02', '纸上的水彩圆钟'], ['玻璃窗','制作参考','水彩玻璃窗']] })
    expect(final.conflicts.join('\n')).toContain('保留原提示词')
    expect(final.raw?.meta).toMatchObject({ asset_prompt_profiles: { 道具资产: { 玻璃窗: { mode: 'external' } } } })
  })
  it('rejects duplicated scene numbers and invented evidence without advancing the checkpoint', async () => {
    const draft = createBreakdownDraft({ script: secondText, previousScript: firstText, previousRaw: first(), materials })
    const store = checkpoint()
    for (const [raw, message] of [[part('02', '瞎编的摘句'), '找不到'], [part('01', '钟停在十点。'), '重复']] as const) {
      await expect(runOriginalBreakdown({ draft, materials, generatePrompt: async () => JSON.stringify(raw), onCheckpoint: store })).rejects.toThrow(message)
      expect(store.mock.calls.at(-1)![0].completed).toBe(0)
    }
    expect(draft.combinedScript).toBe(script)
  })
  it('resolves an explicitly mapped prop label from the next episode and keeps its source evidence canonical', async () => {
    const old = { ...first(), canon: { prop: { 墙上的钟: '圆钟' } } }
    const draft = createBreakdownDraft({ script: secondText, previousRaw: old, previousScript: firstText, materials })
    const delta = part('02', '钟停在十点。', ['墙上的钟', '场次 02', '旧钟'])
    delta.scene_index[0].props = ['墙上的钟']
    delta.source_check['02'][0].props = ['墙上的钟']
    const final = await runOriginalBreakdown({ draft, materials, generatePrompt: async () => JSON.stringify(delta), onCheckpoint: checkpoint() })
    expect(final.raw?.assets).toMatchObject({ 道具资产: [['圆钟','场次 01；场次 02','纸上的水彩圆钟']] })
    expect(final.raw?.source_check).toMatchObject({ '02': [{ quote: '钟停在十点。', props: ['圆钟'] }] })
  })
  it('halts between paid units after persisting the current result', async () => {
    const draft = createBreakdownDraft({ script, materials })
    const abort = new AbortController()
    const generate = vi.fn(async () => JSON.stringify(first()))
    const store = vi.fn(async (d: BreakdownDraft) => { if (d.completed === 1) abort.abort() })
    await expect(runOriginalBreakdown({ draft, materials, signal: abort.signal, generatePrompt: generate, onCheckpoint: store })).rejects.toThrow('暂停')
    expect(generate).toHaveBeenCalledTimes(1)
    expect(store.mock.calls[0][0].completed).toBe(1)
  })
  it('saves the final JSON on strict-review failure and rechecks manual corrections without billing another generation', async () => {
    const draft = createBreakdownDraft({ script: firstText, materials })
    const store = checkpoint()
    await expect(runOriginalBreakdown({ draft, materials, generatePrompt: async () => JSON.stringify(first()), onCheckpoint: store,
      validate: () => { throw new Error('校核未通过') } })).rejects.toThrow('校核未通过')
    const saved = store.mock.calls.at(-1)![0]
    expect(saved.completed).toBe(1)
    const fixed = replaceBreakdownRaw(saved, saved.raw)
    const generate = vi.fn()
    const validate = vi.fn()
    await runOriginalBreakdown({ draft: fixed, materials, generatePrompt: generate, onCheckpoint: store, validate })
    expect(generate).not.toHaveBeenCalled()
    expect(validate).toHaveBeenCalledTimes(1)
    await expect(runOriginalBreakdown({ draft: saved, materials, promptRules: '改用另一写法', generatePrompt: generate, onCheckpoint: store })).rejects.toThrow('规则')
  })
})
