import { app } from 'electron'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { unzipSync } from 'fflate'
import { afterEach, expect, it, vi } from 'vitest'
import { bundledOriginalSkillPath, getOriginalSkillInfo, renderOriginalMasterTable } from './originalSkill'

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
