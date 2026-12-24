import { app } from 'electron'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { unzipSync } from 'fflate'
import { afterEach, expect, it, vi } from 'vitest'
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
