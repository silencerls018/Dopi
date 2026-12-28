import { app } from 'electron'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { unzipSync } from 'fflate'
import { afterEach, expect, it, vi } from 'vitest'
import { importDramaMasterTable } from '../shared/drama/model'
import { bundledOriginalSkillPath, getOriginalSkillInfo, originalExamplePath, renderOriginalMasterTable, renderVerifiedMasterTable, withOriginalExampleMaterials } from './originalSkill'

const zip = fs.readFileSync(path.join(process.cwd(), 'resources/drama-master-table/drama-master-table.zip'))
const originals = unzipSync(zip)
const read = (file: string) => Buffer.from(originals['drama-master-table/' + file]).toString('utf8')
const example = 'assets/example/末班车'

afterEach(() => vi.restoreAllMocks())

it('uses the pinned instructions and all four references from the user archive', async () => {
  const info = await getOriginalSkillInfo()
  expect(info.name).toBe('drama-master-table')
  expect(info.version).toBe('1.7.1')
  expect(info.instructions).toBe(read('SKILL.md'))
  expect(info.references).toHaveLength(4)
  for (const reference of info.references) expect(reference.text).toBe(read(reference.path))
  expect(info.promptSource).toContain('references/03-prompt-rules.md')
})

it('ships the same writing instructions as the editable copies, without the obsolete photo-only rules', async () => {
  const info = await getOriginalSkillInfo()
  expect(info.instructions).toContain('dopi_writing_revision: "2"')
  for (const file of ['01-workflow.md', '02-data-schema.md', '03-prompt-rules.md']) {
    const copy = fs.readFileSync(path.join('src/workbench/dramaAssets/rules', file), 'utf8')
    expect(read('references/' + file)).toBe(copy.replaceAll('\r\n', '\n'))
  }
  const rules = read('references/03-prompt-rules.md')
  expect(rules).not.toMatch(/背景为纯白色|固定正向前缀|不得出现手|8K分辨率/)
  for (const word of ['40°', '右手臂', '人体模型', '纯灰色空间', 'Cinematic stop-motion movie still.', 'Color palette:']) {
    expect(rules).toContain(word)
  }
  for (const aspect of ['9:16', '21:9', '16:9']) expect(rules).toContain('--ar ' + aspect + ' --v 9')
})

it('renders all three new templates and preserves image edits, age and scene-specific states', async () => {
  const raw = JSON.parse(read(example + '.json'))
  const prompts = read('references/03-prompt-rules.md').split('```text\n').slice(1).map(s => s.split('\n')[0])
  expect(prompts).toHaveLength(3)
  const groups = ['人物资产', '场景资产', '道具资产']
  for (const [i, category] of groups.entries()) raw.assets[category][0][2] = prompts[i]
  raw.asset_versions.人物资产['林岚（灰色雨衣）'].age_stage = '青年'
  raw.asset_versions.人物资产['林岚（米白色针织衫）'].age_stage = '青年'
  const { html, raw: verified } = await renderVerifiedMasterTable(raw, read(example + '.txt'))
  const library = importDramaMasterTable(verified)
  for (const prompt of prompts) {
    expect(library.assets.some(asset => asset.prompt === prompt)).toBe(true)
    expect(html).toContain(prompt.replaceAll('"', '&quot;'))
  }
  const outfit = library.assets.find(a => a.canonicalName === '林岚（米白色针织衫）')
  expect(outfit).toMatchObject({ ageStage: '青年', dependencies: [{ sourceName: '林岚（灰色雨衣）', editKind: 'wardrobe' }] })
  for (const category of groups.slice(1)) {
    const name = raw.assets[category][0][0]
    expect(library.assets.find(a => a.canonicalName === name)?.states).toEqual(raw.asset_versions[category][name].states)
  }
})

it('keeps age, location and prop variants bound to their source images on a later scene', async () => {
  const raw = JSON.parse(read(example + '.json'))
  const heading = 'SC05 候车室 日 内'
  const quote = '三十年后，林岚披着灰色雨衣回到白天的候车室。墙上的圆钟表蒙已经裂开。'
  const cast = '林岚（中年）', hall = '候车室（日）', clock = '候车室圆钟（破损）'
  const scenes = [hall], props = [clock]
  const sc = '05', scname = '重返候车室'
  raw.scene_index.push({ sc, scname })
  raw.rows.push({ sc, scname, role_key: 'LIN', asset: cast, scenes, props, fit: '灰色雨衣', state: '无' })
  raw.source_check[sc] = [{ quote, cast: { LIN: cast }, scenes, props }]
  raw.asset_versions.人物资产['林岚（灰色雨衣）'].age_stage = '青年'
  const variants = [
    ['人物资产', cast, '林岚（灰色雨衣）', '保留图1的人物身份，使容貌自然衰老三十年。'],
    ['场景资产', hall, '候车室（夜）', '将图1改成白天，保留长椅与窗户位置。'],
    ['道具资产', clock, '候车室圆钟', '在图1圆钟表蒙上加入裂纹。'],
  ]
  for (const [category, name, source, change] of variants) {
    raw.assets[category].push([name, '场次 05', change])
    const version = { source_asset: source, edit_prompt: change }
    if (category === '人物资产') {
      raw.look_edits[name] = { ...version, changes: change }
      raw.asset_versions[category][name] = { age_stage: '中年', role_key: 'LIN' }
    } else raw.asset_versions[category][name] = version
  }
  const script = read(example + '.txt') + '\n' + heading + '\n人物：林岚\n' + quote
  const verified = await renderVerifiedMasterTable(raw, script)
  const library = importDramaMasterTable(verified.raw)
  for (const [, name, source, change] of variants) {
    const asset = library.assets.find(a => a.canonicalName === name)!
    expect(asset.dependencies).toMatchObject([{ sourceName: source, editPrompt: change }])
    if (name === cast) expect(asset.ageStage).toBe('中年')
    expect(verified.html).toContain(change)
  }
})

it('retains manual and external text but rejects unfinished templates and crossed legacy labels', async () => {
  const raw = JSON.parse(read(example + '.json'))
  const [scene] = raw.assets.场景资产
  const [prop] = raw.assets.道具资产
  const old = scene[2]
  scene[2] = 'A waiting room at dawn.\nChinese lettering above the door.'
  prop[2] = '指定道具的自定义写法'
  raw.meta.asset_prompt_profiles = { 道具资产: { [prop[0]]: { mode: 'external', source: '用户模板', fingerprint: 'f'.repeat(64) } } }
  const edited = await renderVerifiedMasterTable(raw)
  expect(edited.raw).toMatchObject({ assets: raw.assets })
  scene[2] = 'film still. "your subject here" --ar 21:9 --v 9'
  await expect(renderVerifiedMasterTable(raw)).rejects.toThrow('主体占位词')
  scene[2] = '错误名称' + old
  await expect(renderVerifiedMasterTable(raw)).rejects.toThrow('旧稿名称或前缀类别不符')
})

it('exposes the complete linked working example only for its bound schema and preserves saved examples', async () => {
  const info = await getOriginalSkillInfo()
  const materials = withOriginalExampleMaterials(info.references, info.version)
  expect(materials.slice(info.references.length)).toEqual([{ path: originalExamplePath, text: read(example + '.json') }])
  expect(withOriginalExampleMaterials(materials, info.version)).toBe(materials)
  const saved = [...info.references, { path: originalExamplePath, text: 'saved snapshot' }]
  expect(withOriginalExampleMaterials(saved, info.version)).toBe(saved)
  const different = [{ path: 'references/02-data-schema.md', text: 'see ../assets/example/末班车.json' }]
  expect(withOriginalExampleMaterials(different, info.version)).toBe(different)
  expect(withOriginalExampleMaterials(info.references, '1.6')).toBe(info.references)
})

it('provides a complete verified directory for ordinary canvas Skill selection', () => {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'dopi-skill-selection-test-'))
  vi.spyOn(app, 'getPath').mockReturnValue(directory)
  try {
    const entry = bundledOriginalSkillPath()
    expect(fs.readFileSync(entry, 'utf8')).toBe(read('SKILL.md'))
    const script = path.join(path.dirname(entry), 'scripts/read_prompt_skill.py')
    expect(fs.readFileSync(script, 'utf8')).toBe(read('scripts/read_prompt_skill.py'))
    expect(fs.statSync(path.join(path.dirname(entry), 'prompt-skill')).isDirectory()).toBe(true)
    expect(bundledOriginalSkillPath()).toBe(entry)
    fs.appendFileSync(script, '\n# modified')
    expect(bundledOriginalSkillPath).toThrow(/已更改/)
  } finally { fs.rmSync(directory, { recursive: true, force: true }) }
})

it('renders the original four-scene example byte-for-byte with and without its source', async () => {
  const raw = JSON.parse(read(example + '.json'))
  const source = read(example + '.txt')
  const expected = read(example + '.html')
  const checked = await renderOriginalMasterTable(raw, source)
  expect(checked).toEqual({ html: expected, sourceChecked: true })
  expect(await renderOriginalMasterTable(raw)).toEqual({ html: expected, sourceChecked: false })
  await expect(renderOriginalMasterTable(raw, source.replace('SC02', 'SC09'))).rejects.toThrow(/原版总表校验失败/)
})

it('preserves optional look suggestions through verification without changing the printed report', async () => {
  const raw = JSON.parse(read(example + '.json'))
  const target = '林岚（米白色针织衫）'
  const suggestions = ['深色翻领衬衫', '灰色西装外套', '条纹长袖衬衫']
  raw.look_edits[target].outfit_suggestions = suggestions
  const result = await renderVerifiedMasterTable(raw, read(example + '.txt'))
  expect(result.raw).toMatchObject({ look_edits: { [target]: { outfit_suggestions: suggestions } } })
  expect(result.html).toBe(read(example + '.html'))
})

it('binds a unique scene title followed by an inline action and still checks headings and scene quotes', async () => {
  const raw = JSON.parse(read(example + '.json'))
  const title = 'SC01 候车室 夜 内'
  const fullLine = title + ' △钟声响起。'
  const source = read(example + '.txt').replace(title, fullLine)
  raw.scene_index[0].source_heading = title
  const result = await renderVerifiedMasterTable(raw, source)
  expect(result.sourceChecked).toBe(true)
  expect(result.raw.scene_index).toMatchObject([{ source_heading: fullLine }, ...raw.scene_index.slice(1)])
  await expect(renderOriginalMasterTable(raw, source + '\n' + title + ' △灯光熄灭。')).rejects.toThrow(/原文标题找不到|重复/)
  raw.scene_index[0].source_heading = '第01集 ' + title
  await expect(renderOriginalMasterTable(raw, source)).rejects.toThrow('按原文整行填写 source_heading：' + fullLine)
  raw.scene_index[0].source_heading = title
  raw.source_check[raw.scene_index[0].sc][0].quote = '秒针突然开始倒走。'
  await expect(renderOriginalMasterTable(raw, source)).rejects.toThrow(/原文中找不到审校摘句/)
})

it('exports a wardrobe edit as copyable clothing instructions and keeps the original portrait as its reference', async () => {
  const raw = JSON.parse(read(example + '.json'))
  const target = '林岚（米白色针织衫）'
  const clothing = '上衣换成素色圆领棉质短袖，领口和肩线松垮，前胸有轻微汗印。下身换成深灰色宽松直筒运动裤，赤足。'
  raw.look_edits[target] = { source_asset: '林岚（灰色雨衣）', edit_kind: 'wardrobe', changes: clothing }
  raw.assets['人物资产'].find((row: string[]) => row[0] === target)[2] = clothing
  for (const row of raw.rows) if (row.asset === target && typeof row.prompt === 'string') row.prompt = clothing
  const { html } = await renderOriginalMasterTable(raw)
  const copyable = [...html.matchAll(/<p class="prompt-text" data-kind="edit">([\s\S]*?)<\/p>/g)].map(match => match[1])
  expect(copyable).toContain(clothing)
  expect(html).toContain('林岚（灰色雨衣）')
})

it('accepts and exports character portraits with the framing supplied by their writing rules', async () => {
  const raw = JSON.parse(read(example + '.json'))
  const people: string[][] = raw.assets['人物资产']
  const first = people.find(([name]) => name === '林岚（灰色雨衣）')!
  const second = people.find(([name]) => name === '周叔（站务制服）')!
  first[2] = '林岚穿灰色雨衣站在月台上，平视半身像，侧后方的站灯勾出湿衣领。'
  second[2] = '站务员穿藏蓝制服，全身三视图，依次展示正面、侧面和背面。'
  raw.meta.asset_prompt_profiles = { 人物资产: { [second[0]]: { mode: 'external', source: '制服设定集', fingerprint: 'a'.repeat(64) } } }
  const { html } = await renderOriginalMasterTable(raw)
  for (const row of [first, second]) expect(html).toContain('>' + row[2] + '</p>')
})

it('rejects malformed or oversized input before publication', async () => {
  await expect(renderOriginalMasterTable([])).rejects.toThrow(/工作稿对象/)
  await expect(renderOriginalMasterTable({ text: '文'.repeat(3 * 1024 * 1024) })).rejects.toThrow(/8 MB/)
  await expect(renderOriginalMasterTable({})).rejects.toThrow(/原版总表校验失败/)
})
