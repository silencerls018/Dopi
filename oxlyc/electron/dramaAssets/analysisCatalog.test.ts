import fs from 'node:fs'
import { unzipSync } from 'fflate'
import { expect, it } from 'vitest'
import { includeProjectReferences } from './analysisCatalog'
import { renderOriginalMasterTable } from './originalSkill'
import { mergeBreakdownUnit, type PromptProfile } from '../shared/drama/originalBreakdownMerge'
import { splitBreakdownUnits } from '../shared/drama/originalBreakdownUnits'

const archive = unzipSync(fs.readFileSync('resources/drama-master-table/drama-master-table.zip'))
const sample = (ext: string) => Buffer.from(archive['drama-master-table/assets/example/末班车.' + ext]).toString('utf8')
const units = splitBreakdownUnits(sample('txt').trim())
const builtin: PromptProfile = { mode: 'builtin', source: 'prompt-skill', fingerprint: '' }
const custom: PromptProfile = { mode: 'external', source: '雨衣定妆', fingerprint: 'a'.repeat(64) }
const raincoat = '林岚（灰色雨衣）', sweater = '林岚（米白色针织衫）'

function catalog() {
  const raw = JSON.parse(sample('json'))
  raw.meta.asset_prompt_profiles = { 人物资产: { [raincoat]: custom } }
  raw.canon = { scene: { 夜候车室: '候车室（夜）' }, prop: { 墙上的钟: '候车室圆钟' } }
  return raw
}
function onlyUses(old: ReturnType<typeof catalog>, sc: string) {
  return {
    meta: { title: '《末班车》', source: '末班车.txt' },
    scene_index: structuredClone(old.scene_index.filter((s: { sc: string }) => s.sc === sc)),
    rows: structuredClone(old.rows.filter((r: { sc: string }) => r.sc === sc)),
    source_check: { [sc]: structuredClone(old.source_check[sc]) },
    roles: [], assets: { 人物资产: [], 场景资产: [], 道具资产: [] },
  }
}

it('renders one submitted scene using its existing costume, required base look and their own writing profiles', async () => {
  const old = catalog()
  const before = JSON.stringify(old)
  const delta = onlyUses(old, '04')
  const base = includeProjectReferences(delta, null, old, builtin)
  const { raw } = mergeBreakdownUnit(base, delta, units[3].text, builtin)
  expect(raw.assets).toMatchObject({
    人物资产: [[sweater, '场次 04', expect.any(String)], [raincoat, '制作参考', expect.any(String)]],
    场景资产: [['公寓玄关（晨）', '场次 04', expect.any(String)]], 道具资产: [],
  })
  expect(raw.meta).toMatchObject({ asset_prompt_profiles: { 人物资产: { [raincoat]: custom, [sweater]: builtin } } })
  expect(raw.asset_versions).toMatchObject({ 人物资产: { [raincoat]: { role_key: 'LIN' } } })
  expect(raw.roles).toEqual(old.roles.slice(0, 1))
  expect(raw.source_check).toEqual(delta.source_check)
  expect(raw.look_edits).toEqual({ [sweater]: old.look_edits[sweater] })
  expect(raw.scene_index).toEqual(delta.scene_index)
  expect(JSON.stringify(old)).toBe(before)
  expect((await renderOriginalMasterTable(raw, units[3].text)).sourceChecked).toBe(true)
})

it('imports aliases used by public fragments or evidence, omits old states and carries the previous draft forward', () => {
  const old = catalog()
  const first = onlyUses(old, '04'), shot = onlyUses(old, '03')
  shot.scene_index[0].public_fragments[0].scenes = ['夜候车室']
  shot.source_check['03'][1].props = ['墙上的钟']
  const draft = mergeBreakdownUnit(includeProjectReferences(first, null, old, builtin), first, units[3].text, builtin).raw
  const prepared = includeProjectReferences(shot, draft, old, builtin)
  const combined = mergeBreakdownUnit(prepared, shot, units[2].text, builtin).raw
  expect(combined.canon).toEqual(old.canon)
  expect(combined.source_check).toEqual({ '04': old.source_check['04'], '03': old.source_check['03'] })
  expect(combined.asset_versions).not.toHaveProperty('场景资产.候车室（夜）.states')
  expect(combined.assets).toMatchObject({ 道具资产: [['候车室圆钟', '场次 03', expect.any(String)]] })
  expect(draft.scene_index).toHaveLength(1)
  expect(includeProjectReferences(shot, draft, undefined, builtin)).toBe(draft)
})
