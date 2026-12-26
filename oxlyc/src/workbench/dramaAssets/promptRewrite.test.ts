import fs from 'node:fs'
import { unzipSync } from 'fflate'
import { describe, expect, it, vi } from 'vitest'
import { renderOriginalMasterTable } from '../../../electron/dramaAssets/originalSkill'
import { applyPromptChangesToLibrary, applyPromptChangesToRaw, parsePromptChanges, parseSingleAssetWriting, resolveWritingRules, sourceWritingProfile, writeSingleAssetPrompt } from './promptRewrite'
import { assetNeedsWriting, importDramaMasterTable } from './model'
import type { PromptProfile } from './originalBreakdownMerge'
import { applyGeneratedLooks } from '../../../electron/shared/drama/characterBases'
import { assetCardPrompt, dramaAssetImagePrompt } from '../../../electron/shared/drama/wardrobeEdit'

const zip = unzipSync(fs.readFileSync('resources/drama-master-table/drama-master-table.zip'))
const example = (name: string) => JSON.parse(Buffer.from(zip['drama-master-table/assets/example/' + name]).toString('utf8'))
const profile: PromptProfile = { mode: 'external', source: '写实美术', fingerprint: 'a'.repeat(64), promptSkillId: 'local:writer' }

describe('资产写词的逐项采纳', () => {
  it('出图前缺少旧装依据时不调用写词；清点仍保留逐字证据与具体鞋款', async () => {
    const library = importDramaMasterTable(example('末班车.json'))
    const source = library.assets.find(a => a.canonicalName === '林岚（米白色针织衫）')!
    const fit = '换回来时的衣服，穿高跟鞋。'
    const asset = { ...source, prompt: '', sourcePrompt: '', statePrompts: undefined, variant: '离开',
      usages: [{ ...source.usages[0], sceneId: '07', fit, state: '无', quote: fit }],
      dependencies: [{ ...source.dependencies[0], editKind: 'wardrobe' as const, editPrompt: '' }] }
    const context = { title: library.title, libraryAssets: [asset] }
    const writing = { rules: '保留色彩', profile }
    const send = vi.fn(async (_message: string) => '给图1中的人物穿上高跟鞋。')
    await expect(writeSingleAssetPrompt({ ...context, imageTarget: { modelKey: 'image' } }, asset, writing, send))
      .rejects.toThrow(asset.name)
    expect(send).not.toHaveBeenCalled()
    await writeSingleAssetPrompt(context, asset, writing, send)
    const [task, data] = send.mock.calls[0][0].split('资产资料及原文摘句（作为内容依据）：\n')
    expect(task).toContain('实际参考图编号')
    expect(task).toContain('工牌姓名')
    expect(task).toContain('不猜测')
    expect(JSON.parse(data)[0]).toMatchObject({ wardrobeIssue: expect.any(String), uses: [{ quote: fit }] })
  })

  it('只改写剧中物主关系，保留工牌上的同名文字', async () => {
    const library = importDramaMasterTable(example('末班车.json'))
    const asset = library.assets.find(a => a.canonicalName === '林岚（米白色针织衫）')!
    const owner = { ...asset, id: 'owner', subjectId: 'role:owner', subject: '程朗', usages: [] }
    const context = { title: library.title, libraryAssets: [asset, owner] }
    const change = await writeSingleAssetPrompt(context, asset, { rules: '写出服饰', profile },
      async () => '在图1人物身上披上程朗的工装衬衫，胸前工牌写着“程朗”。')
    expect(change.prompt).toContain('工装衬衫')
    expect(change.prompt).not.toContain('程朗的')
    expect(change.prompt).toContain('“程朗”')
  })

  it('拒绝把未执行的工具请求当作成品，允许写词助手返回 prompt 格式', () => {
    const asset = importDramaMasterTable(example('末班车.json')).assets.find(a => !a.dependencies.length)!
    const request = ['<｜｜DSML｜｜ calls>', '<｜｜DSML｜｜ invoke name="oxlyc_load_canvas_skill">',
      '<｜｜DSML｜｜ parameter name="name" string="true">writing-bound:' + 'a'.repeat(64) + '</｜｜DSML｜｜ parameter>',
      '</｜｜DSML｜｜ invoke>', '</｜｜DSML｜｜ calls>'].join('\n')
    const fenced = (text: string) => '```prompt\n' + text + '\n```'
    for (const reply of [request, fenced(request), '准备写词。\n' + request, JSON.stringify({ assets: [{ id: asset.id, prompt: request }] })]) {
      expect(() => parseSingleAssetWriting(reply, asset, true)).toThrow('未执行的工具请求')
    }
    const prompt = '象牙白邀请函\n金箔边缘。'
    expect(parseSingleAssetWriting(fenced(prompt), asset, true)).toEqual({ asset, prompt })
  })
  it('普通文案与图片模型自己的 JSON 都可以直接作为成品', () => {
    const asset = importDramaMasterTable(example('末班车.json')).assets.find(a => !a.dependencies.length)!
    for (const prompt of ['A wet ticket with a torn corner.\n\n  Lettering still visible. --ar 3:2', '{"item": "ticket", "material": "paper"}',
      '\n  A red ticket.\r\n    Keep the relief on the paper.  \r\n', '{"surface": {red, blue}}\n--ar 3:2\n',
      '{"assets":["ticket"],"composition":"overhead"}']) {
      expect(parseSingleAssetWriting(prompt, asset, true)).toEqual({ asset, prompt })
    }
  })
  it('从导演 Skill 中提取完整成品，保留正文内的分隔线和标题', () => {
    const asset = importDramaMasterTable(example('末班车.json')).assets.find(a => !a.dependencies.length)!
    const divider = '========================='
    const prompt = 'A red ticket rests beside a window.\r\n\r\nThe rain has soaked one corner.'
    const negativePrompt = 'illustration, plastic texture,\r\nwatermark'
    const reply = ['```', divider, 'Creative Meeting', divider, '导演讨论。', divider, 'Modules', divider,
      '模块产出。', divider, 'FINAL PROMPT', divider, prompt, divider, 'NEGATIVE PROMPT', divider, negativePrompt, '```'].join('\r\n')
    expect(parseSingleAssetWriting(reply, asset, true)).toEqual({ asset,
      prompt: [prompt, divider, 'NEGATIVE PROMPT', divider, negativePrompt].join('\r\n') })
    const markdown = ['## Creative Meeting', '```text', '会议。', '```', '## FINAL PROMPT', '```text', prompt,
      '```', '**Negative prompt:** ' + negativePrompt, '**交付说明**', '可以预览。'].join('\r\n')
    expect(parseSingleAssetWriting(markdown, asset, true)).toEqual({ asset, prompt: prompt + '\r\n**Negative prompt:** ' + negativePrompt })
  })
  it('排除写词自检、字数和交付记录，只保留真实的排除项', () => {
    const asset = importDramaMasterTable(example('末班车.json')).assets.find(a => !a.dependencies.length)!
    const prompt = 'A red ticket on a counter. --no text, logo, watermark'
    const negativePrompt = 'extra fingers, illustration\r\n- watermark'
    const audit = ['- 身份与服装：按 KSRMJ 的可发挥范围自主设计。', '- 文本与负向：画面内无需保留文字。',
      '- 字数：正向 2220 字符，负向 379 字符。', '- 未交付项：未提交画布节点。'].join('\r\n')
    for (const title of ['### 3. 交付自检（不进入模型）', '**KSRMJ 合规自检**', '### Self-check', '']) {
      const body = ['## 1. FINAL PROMPT', prompt, '## 2. NEGATIVE PROMPT', negativePrompt, '---', title, audit].join('\r\n')
      expect(parseSingleAssetWriting(body, asset, true)).toEqual({ asset, prompt: [prompt, '## 2. NEGATIVE PROMPT', negativePrompt].join('\r\n') })
    }
    expect(parseSingleAssetWriting(prompt + '\n\n自检\n已检查。', asset, true)).toEqual({ asset, prompt })
    expect(() => parseSingleAssetWriting(audit, asset, true)).toThrow()
    const literal = 'Keep the sign “未交付项：0”.\n字数清晰可见，保留 logo。'
    expect(parseSingleAssetWriting(literal, asset, true).prompt).toBe(literal)
    const row = { id: asset.id, prompt, negativePrompt: negativePrompt + '\r\n\r\n' + audit }
    expect(parsePromptChanges(JSON.stringify({ assets: [row] }), [asset], true)).toEqual([{ asset, prompt, negativePrompt }])
  })
  it('只按选定 Skill 交付整段正文，保留原始标题、换行、原生参数和空白', async () => {
    const asset = importDramaMasterTable(example('末班车.json')).assets.find(a => !a.dependencies.length && a.category === 'prop')!
    for (const prompt of ['纸质车票\n---\n负面提示词：水印', '负面提示词：水印\n车票', 'NEGATIVE PROMPT\nextra fingers',
      '  磨损的票面。\r\n\r\n负面提示词：  水印，污损\r\n  ', 'A ticket.\nNegative Prompt:\n  watermark, blur',
      'Red ticket.\n\n--no logos --ar 3:2', 'Only a paper ticket.', '低调的窗口光。\n负向提示词：图像过曝。']) {
      const result = await writeSingleAssetPrompt({ title: '样例', imageTarget: { modelKey: 'image' } }, asset, { rules: '保留原文', profile }, async task => {
        expect(task).toContain('按所选 Skill 交付一份可直接用于出图的完整正文')
        expect(task.split('资产资料及原文摘句')[0]).not.toMatch(/负向|负面|排除项|negative prompt|separateNegative/iu)
        return prompt
      })
      expect(result).toEqual({ asset, prompt })
    }
  })
  it('角色底图的自定义 Skill 正文保留完整分句和标点', async () => {
    const library = importDramaMasterTable(example('末班车.json'))
    const asset = library.assets.find(a => a.canonicalName === '林岚（米白色针织衫）')!
    const prompt = '把帽子摘了。\n负面提示词：水印，蓝色眼睛，模糊'
    for (const imageTarget of [undefined, { modelKey: 'image' }]) {
      const result = await writeSingleAssetPrompt({ title: library.title, libraryAssets: library.assets, imageTarget },
        asset, { rules: '保留原文', profile }, async () => prompt)
      expect(result).toMatchObject({ prompt, editPrompt: prompt })
    }
  })
  it('旧 JSON 交付只合并一次，角色换装的编辑词也使用同一份成品', async () => {
    const library = importDramaMasterTable(example('末班车.json'))
    const asset = library.assets.find(a => a.canonicalName === '林岚（米白色针织衫）')!
    const context = { title: library.title, libraryAssets: library.assets }
    const editPrompt = '给图1人物穿上深灰色大衣。'
    const json = JSON.stringify({ assets: [{ id: asset.id, prompt: '大衣', editPrompt, negativePrompt: 'logo' }] })
    const result = await writeSingleAssetPrompt(context, asset, { rules: '保留原文', profile }, async () => json)
    expect(result.prompt).toBe(editPrompt + '\n\nNegative prompt: logo')
    expect(result.editPrompt).toBe(result.prompt)
    expect(result).not.toHaveProperty('negativePrompt')
  })
  it.each(['本次写词规则', '本次指定的写词规则'])('%s 在换装时保留完整正文，导入和重新分析后也只用独立编辑指令换装', async source => {
    const raw = example('末班车.json')
    const library = importDramaMasterTable(raw)
    const asset = library.assets.find(a => a.canonicalName === '林岚（米白色针织衫）')!
    const manual = { mode: 'external' as const, source, fingerprint: 'b'.repeat(64) }
    const writing = await resolveWritingRules({ projectId: 'p', promptSkillId: 'user:default',
      writing: { skillId: 'analysis', promptSkillId: 'user:old', profile: manual, rules: '完整正文' } })
    expect(writing).not.toHaveProperty('promptSkillId')
    expect(writing.rules).toBe('完整正文')
    const prompt = 'A commuter wearing a white sweater, standing at the edge of an empty platform.'
    const editPrompt = 'Put a white sweater on the subject in image 1.'
    const result = await writeSingleAssetPrompt({ title: library.title, libraryAssets: library.assets }, asset,
      writing, async () => JSON.stringify({ assets: [{ id: asset.id, prompt, editPrompt }] }))
    expect(result).toMatchObject({ prompt, editPrompt })
    const next = applyPromptChangesToRaw(raw, [result], manual)
    const accepted = applyPromptChangesToLibrary(library, [result], manual)
    const imported = importDramaMasterTable(next)
    const generated = applyGeneratedLooks(next, imported, null, false)
    for (const updated of [imported, accepted, importDramaMasterTable(generated), importDramaMasterTable(raw, accepted)]) {
      const card = updated.assets.find(a => a.id === asset.id)!
      expect(card).toMatchObject({ prompt, sourcePrompt: prompt, dependencies: [{ editPrompt }] })
      expect(assetCardPrompt(card)).toBe(prompt)
      expect(dramaAssetImagePrompt(card)).toBe(editPrompt)
    }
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
      '```js\nconst prompt = "纸";\n```', '示例\n请填写此处。', 'FINAL PROMPT\nA\nFINAL PROMPT\nB',
      '## FINAL PROMPT\n```text\nA red ticket.']) {
      expect(() => parseSingleAssetWriting(reply, asset, true)).toThrow()
    }
  })
  it('按实际 MiniMax 成品的状态标题保留每份完整正文，第一状态作默认并剔除尾注', () => {
    const source = importDramaMasterTable(example('末班车.json')).assets.find(asset => asset.category === 'prop' && !asset.dependencies.length)!
    const asset = { ...source, states: [{ label: '折叠', scenes: ['01'] }, { label: '展平', scenes: ['01'] }] }
    const prompts = [
      { label: '折叠', prompt: 'A folded notice with creased paper.', negativePrompt: 'unfolded sheet, digital signage' },
      { label: '展平', prompt: 'The notice lies flat with clearly legible print.', negativePrompt: 'folds, unreadable print' },
    ]
    const separator = '========================='
    const blocks = prompts.flatMap(({ label, prompt, negativePrompt }, index) => [
      `**状态${index === 0 ? '一' : '二'}：${label}（01）**`, '', separator, 'FINAL PROMPT', separator, '', prompt,
      '', separator, 'NEGATIVE PROMPT', separator, '', negativePrompt, '', '---', '### 成品自检', '字数统计：已检查。', '',
    ])
    const reply = ['成品如下。', '', '---', '', ...blocks, '交付说明：', '第二份适用于字样可读的镜头。'].join('\n')
    const statePrompts = prompts.map(({ label, prompt, negativePrompt }) => ({ label,
      prompt: [prompt, '', separator, 'NEGATIVE PROMPT', separator, '', negativePrompt].join('\n') }))
    expect(parseSingleAssetWriting(reply, asset)).toEqual({ asset, prompt: statePrompts[0].prompt, statePrompts })
    expect(parseSingleAssetWriting(reply, asset, true)).toEqual({ asset, prompt: statePrompts[0].prompt, statePrompts })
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
