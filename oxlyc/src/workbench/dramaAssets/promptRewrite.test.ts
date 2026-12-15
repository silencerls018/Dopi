import fs from 'node:fs'
import { unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { renderOriginalMasterTable } from '../../../electron/dramaAssets/originalSkill'
import { applyPromptChangesToLibrary, applyPromptChangesToRaw, parsePromptChanges, parseSingleAssetWriting, sourceWritingProfile } from './promptRewrite'
import { assetNeedsWriting, importDramaMasterTable } from './model'
import type { PromptProfile } from './originalBreakdownMerge'

const zip = unzipSync(fs.readFileSync('resources/drama-master-table/drama-master-table.zip'))
const example = (name: string) => JSON.parse(Buffer.from(zip['drama-master-table/assets/example/' + name]).toString('utf8'))
const profile: PromptProfile = { mode: 'external', source: '写实美术', fingerprint: 'a'.repeat(64), promptSkillId: 'local:writer' }

describe('资产写词的逐项采纳', () => {
  it('普通文案与图片模型自己的 JSON 都可以直接作为成品', () => {
    const asset = importDramaMasterTable(example('末班车.json')).assets.find(a => !a.dependencies.length)!
    for (const prompt of ['A wet ticket with a torn corner.\n\n  Lettering still visible. --ar 3:2', '{"item": "ticket", "material": "paper"}',
      '\n  A red ticket.\r\n    Keep the relief on the paper.  \r\n', '{"surface": {red, blue}}\n--ar 3:2\n',
      '{"assets":["ticket"],"composition":"overhead"}']) {
      expect(parseSingleAssetWriting(prompt, asset, true)).toEqual({ asset, prompt })
    }
  })
  it('从导演 Skill 第 13 步的完整交付中取出正负向原文，排除会议、模块和分隔线', () => {
    const asset = importDramaMasterTable(example('末班车.json')).assets.find(a => !a.dependencies.length)!
    const divider = '========================='
    const prompt = 'A red ticket rests beside a window.\r\n\r\nThe rain has soaked one corner.'
    const negativePrompt = 'illustration, plastic texture,\r\nwatermark'
    const reply = ['```', divider, 'Creative Meeting', divider, '导演讨论。', divider, 'Modules', divider,
      '模块产出。', divider, 'FINAL PROMPT', divider, prompt, divider, 'NEGATIVE PROMPT', divider, negativePrompt, '```'].join('\r\n')
    expect(parseSingleAssetWriting(reply, asset, true)).toEqual({ asset, prompt, negativePrompt })
    const markdown = ['## Creative Meeting', '```text', '会议。', '```', '## FINAL PROMPT', '```text', prompt,
      '```', '**Negative prompt:** ' + negativePrompt, '**交付说明**', '可以预览。'].join('\r\n')
    expect(parseSingleAssetWriting(markdown, asset, true)).toEqual({ asset, prompt, negativePrompt })
  })
  it('有参考图时支持普通编辑指令，也允许单独编写参考图编辑段', () => {
    const asset = importDramaMasterTable(example('末班车.json')).assets.find(a => a.dependencies.length)!
    const prompt = 'Change the fabric to dark blue linen.'
    const editPrompt = '图一中的上衣换成深蓝色亚麻衫。'
    expect(parseSingleAssetWriting(prompt, asset, true)).toEqual({ asset, prompt, editPrompt: prompt })
    expect(parseSingleAssetWriting(prompt + '\n参考图编辑指令：' + editPrompt, asset, true)).toEqual({ asset, prompt, editPrompt })
  })
  it('从读前说明后取得唯一的旧资产信封，保留 ID 校验并拒绝截断和多份结果', () => {
    const asset = importDramaMasterTable(example('末班车.json')).assets.find(a => !a.dependencies.length)!
    const prompt = '图中保留“{}”字样。\n --ar 3:2'
    const json = JSON.stringify({ assets: [{ id: asset.id, prompt }] })
    const intro = '我先读取这次选择的写词规则。\n\n'
    expect(parseSingleAssetWriting(intro + json, asset, true)).toEqual({ asset, prompt })
    expect(parseSingleAssetWriting('我先读取 `SKILL.md`。' + json, asset, true)).toEqual({ asset, prompt })
    expect(() => parseSingleAssetWriting('{"assets":', asset, true)).toThrow('不完整')
    for (const value of [json + '\n' + json, json.slice(0, -1), json.replace(asset.id, 'wrong-id'), json + '\n{"assets":']) {
      expect(() => parseSingleAssetWriting(intro + value, asset, true)).toThrow()
    }
  })
  it('拒绝空回复、只有准备过程的回复、代码示例和重复或缺失的成品段', () => {
    const [asset] = importDramaMasterTable(example('末班车.json')).assets
    for (const reply of ['', '我先读取写词 Skill，然后开始执行。', 'Creative Meeting\n先确定光线。\nModules\n机位与场景。',
      'NEGATIVE PROMPT\nextra fingers', '```js\nconst prompt = "纸";\n```', '示例\n请填写此处。', 'FINAL PROMPT\nA\nFINAL PROMPT\nB',
      '## FINAL PROMPT\n```text\nA red ticket.']) {
      expect(() => parseSingleAssetWriting(reply, asset, true)).toThrow()
    }
  })
  it('按实际 MiniMax 成品的状态标题拆开正负向，第一状态作默认并剔除尾注', () => {
    const source = importDramaMasterTable(example('末班车.json')).assets.find(asset => asset.category === 'prop' && !asset.dependencies.length)!
    const asset = { ...source, states: [{ label: '折叠', scenes: ['01'] }, { label: '展平', scenes: ['01'] }] }
    const prompts = [
      { label: '折叠', prompt: 'A folded notice with creased paper.', negativePrompt: 'unfolded sheet, digital signage' },
      { label: '展平', prompt: 'The notice lies flat with clearly legible print.', negativePrompt: 'folds, unreadable print' },
    ]
    const separator = '========================='
    const blocks = prompts.flatMap(({ label, prompt, negativePrompt }, index) => [
      `**状态${index === 0 ? '一' : '二'}：${label}（01）**`, '', separator, 'FINAL PROMPT', separator, '', prompt,
      '', separator, 'NEGATIVE PROMPT', separator, '', negativePrompt, '', '---', '',
    ])
    const reply = ['成品如下。', '', '---', '', ...blocks, '交付说明：', '第二份适用于字样可读的镜头。'].join('\n')
    const { prompt, negativePrompt } = prompts[0]
    expect(parseSingleAssetWriting(reply, asset)).toEqual({ asset, prompt, negativePrompt, statePrompts: prompts })
    expect(parseSingleAssetWriting(reply, asset, true)).toEqual({ asset, prompt, negativePrompt, statePrompts: prompts })
  })
  it('各状态内独立保留双语与编辑词，拒绝不完整或没有状态归属的多份成品', () => {
    const asset = importDramaMasterTable(example('末班车.json')).assets.find(item => item.dependencies.length)!
    const reply = [
      '## 状态一：淋湿', 'FINAL PROMPT (English)', 'The wet fabric is darker.', '最终提示词（中文）', '湿布颜色变深。',
      '参考图编辑指令：保留原身份和服装，把布料淋湿。',
      '## 状态二：风干', 'FINAL PROMPT (English)', 'The dry cloth has a matte finish.', '最终提示词（中文）', '干布表面哑光。',
      '参考图编辑指令：保留原身份和服装，让布料风干。',
    ].join('\n')
    const result = parseSingleAssetWriting(reply, asset, true, 'zh')
    expect(result.statePrompts).toEqual([
      { label: '淋湿', prompt: '湿布颜色变深。', editPrompt: '保留原身份和服装，把布料淋湿。', promptLanguage: 'zh' },
      { label: '风干', prompt: '干布表面哑光。', editPrompt: '保留原身份和服装，让布料风干。', promptLanguage: 'zh' },
    ])
    expect(() => parseSingleAssetWriting('FINAL PROMPT\nA\n' + reply, asset)).toThrow('未标明状态')
    expect(() => parseSingleAssetWriting(reply + '\n状态三：翻面\nNEGATIVE PROMPT\nB', asset)).toThrow('翻面')
    expect(() => parseSingleAssetWriting(reply.replace('状态二：风干', '状态二：淋湿'), asset)).toThrow('重复的状态')
  })
  it('从写词会议与交付说明之间提取唯一的 JSON 成品，保留原词和格式', () => {
    const [asset] = importDramaMasterTable(example('末班车.json')).assets
    const prompt = '  保持图中人物身份。\n换成日常便装，保留衣服上的「{ }」图案。 '
    const json = JSON.stringify({ assets: [{ id: asset.id, prompt }] }, null, 2)
    const reply = ['**创作会议要点**', '保持原型图中的同一人物。', '```json', json, '```', '**交付说明**'].join('\r\n')
    expect(parsePromptChanges(reply, [asset], true)[0].prompt).toBe(prompt)
    expect(parsePromptChanges('```' + json + '```', [asset], true)[0].prompt).toBe(prompt)
  })
  it('拒绝多个交付块、截断的块、错误的资产 ID 及资产数量', () => {
    const [asset] = importDramaMasterTable(example('末班车.json')).assets
    const row = { id: asset.id, prompt: '换上日常便装。' }
    const json = JSON.stringify({ assets: [row] })
    const fenced = (body: string) => '```json\n' + body + '\n```'
    for (const reply of [
      fenced(json) + '\n' + fenced(json),
      '```json\n' + json,
      fenced(json) + '\n```json\n' + json,
      fenced(json.slice(0, -1)),
      fenced(JSON.stringify({ assets: [{ ...row, id: 'wrong-id' }] })),
      fenced(JSON.stringify({ assets: [] })),
    ]) {
      expect(() => parsePromptChanges('创作会议\n' + reply + '\n交付说明', [asset], true)).toThrow()
    }
  })
  it('更新原始旧稿内的提示词副本和各资产来源，原版渲染出新的 HTML', async () => {
    const raw = example('legacy-synthetic.json')
    const library = importDramaMasterTable(raw)
    const assets = (['character', 'prop', 'scene'] as const).map(kind => library.assets.find(a => a.category === kind)!)
    const changes = assets.map((asset, i) => ({ asset, prompt: '写实美术，保留材质与原本样貌。' + i }))
    const result = applyPromptChangesToRaw(raw, changes, profile)
    const next = applyPromptChangesToLibrary(library, changes, profile)
    const report = await renderOriginalMasterTable(result)
    for (const c of changes) {
      expect(report.html).toContain(c.prompt)
      expect(next.assets.find(a => a.id === c.asset.id)).toMatchObject({ prompt: c.prompt, writingProfile: profile })
      expect(sourceWritingProfile(result, c.asset)).toEqual(profile)
      expect(c.asset.prompt).not.toEqual(c.prompt)
    }
    expect(next.assets.filter(a => !assets.some(b => a.id === b.id)))
      .toEqual(library.assets.filter(a => !assets.some(b => a.id === b.id)))
    expect(next.scenes).toBe(library.scenes)
    expect(result.meta).toMatchObject({ asset_prompt_profiles: { 道具资产: { [assets[1].canonicalName]: profile } } })
  })
  it('将缺少底图编辑词的道具列为待补项，保留其已审核的底图与归属', () => {
    const raw = example('末班车.json')
    const variant = '缺角红车票（淋湿）'
    raw.assets['道具资产'].push([variant, '仅作参考', '边缘被雨水浸湿的车票'])
    raw.asset_versions['道具资产'][variant] = { source_asset: '缺角红车票' }
    const draft = importDramaMasterTable(raw, undefined, true)
    const [missing] = draft.assets.filter(assetNeedsWriting)
    expect(missing.canonicalName).toBe(variant)
    expect(() => parsePromptChanges(JSON.stringify({ assets: [{ id: missing.id, prompt: missing.prompt }] }), [missing])).toThrow('编辑提示词')
    const complete = '  图一的红车票，缺角边缘湿透。\n'
    expect(parsePromptChanges(JSON.stringify({ assets: [{ id: missing.id, prompt: complete }] }), [missing], true)[0].prompt).toBe(complete)
    const updated = applyPromptChangesToRaw(raw, [{ asset: missing, prompt: missing.prompt, editPrompt: '保留图1的票面和缺角，让边缘浸水变深。' }], profile)
    const result = importDramaMasterTable(updated)
    expect(result.assets.filter(assetNeedsWriting)).toEqual([])
    expect(result.assets.find(a => a.id === missing.id)?.dependencies[0].sourceId).toBe(missing.dependencies[0].sourceId)
  })
  it('保留底图身份并更新原版参考图编辑词；过期预览和缺少有效 ID 的回包不能被采纳', async () => {
    const raw = example('末班车.json')
    const library = importDramaMasterTable(raw)
    const asset = library.assets.find(a => a.category === 'character' && a.dependencies.length)!
    const proposed = [{ id: asset.id, prompt: '穿针织衫的定妆照', editPrompt: '保留图1五官和发型，衣服换成米白针织衫。' }]
    const changes = parsePromptChanges(JSON.stringify({ assets: proposed }), [asset])
    const result = applyPromptChangesToRaw(raw, changes, profile)
    const updated = applyPromptChangesToLibrary(library, changes, profile)
    const report = await renderOriginalMasterTable(result)
    expect(report.html).toContain(proposed[0].editPrompt)
    const changed = updated.assets.find(a => a.id === asset.id)!
    expect(changed.dependencies[0]).toEqual({ ...asset.dependencies[0], editPrompt: proposed[0].editPrompt })
    expect(() => applyPromptChangesToLibrary(updated, changes, profile)).toThrow('已修改')
    expect(() => parsePromptChanges(JSON.stringify({ assets: [{ ...proposed[0], id: 'unexpected' }] }), [asset])).toThrow()
  })
  it('换装卡只返回一句服装变化也能采纳并保留底图引用', () => {
    const raw = example('末班车.json')
    const target = '林岚（米白色针织衫）'
    const library = importDramaMasterTable(raw)
    const asset = library.assets.find(a => a.canonicalName === target)!
    const change = '给图1中的人物换上米白色针织衫、深蓝色直筒裤和白色帆布鞋。'
    const changes = parsePromptChanges(JSON.stringify({ assets: [{ id: asset.id, prompt: change }] }), [asset])
    const updated = applyPromptChangesToRaw(raw, changes, profile)
    expect(updated.look_edits).toMatchObject({ [target]: { source_asset: raw.look_edits[target].source_asset, edit_prompt: change } })
    const persisted = importDramaMasterTable(updated).assets.find(a => a.id === asset.id)!
    expect(persisted.prompt).toBe(change)
    expect(persisted.dependencies[0]).toMatchObject({ sourceId: asset.dependencies[0].sourceId, editPrompt: change })
  })
})
