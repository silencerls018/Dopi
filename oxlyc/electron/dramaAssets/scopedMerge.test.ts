import fs from 'node:fs'
import { unzipSync } from 'fflate'
import { expect, it } from 'vitest'
import { importDramaMasterTable } from '../shared/drama/model'
import { splitBreakdownUnits } from '../shared/drama/originalBreakdownUnits'
import { renderOriginalMasterTable } from './originalSkill'
import { mergeScopedAnalysis } from './scopedMerge'

const zip = unzipSync(fs.readFileSync('resources/drama-master-table/drama-master-table.zip'))
const example = (extension: string) => Buffer.from(zip['drama-master-table/assets/example/末班车.' + extension]).toString('utf8')
const script = example('txt').trim()
const sample = JSON.parse(example('json'))
const units = splitBreakdownUnits(script)
const initial = { raw: sample, script, html: '', skillId: 'builtin:drama-master-table-1.7.1',
  version: '1.7.1', sha256: '', promptSource: 'prompt-skill', sourceChecked: true }
const room = '候车室（夜）'
const clock = '候车室圆钟'
const only = (category: string, name: string, scene: string) => {
  const row = sample.assets[category].find((r: string[]) => r[0] === name)
  return [name, '场次 ' + scene, row[2]]
}
function revisedClock() {
  const newClock = '铜壳圆钟'
  const replaceClock = (value: unknown) => JSON.parse(JSON.stringify(value).replaceAll(clock, newClock))
  return { ...structuredClone(sample), roles: [], rows: [],
    scene_index: replaceClock([sample.scene_index[2]]), source_check: replaceClock({ '03': sample.source_check['03'] }),
    assets: { 人物资产: [], 场景资产: [only('场景资产',room,'03')], 道具资产: [[newClock,'场次 03',only('道具资产',clock,'03')[2]]] },
    asset_versions: { 场景资产: { [room]: { states: [{label:'夜间空镜',scenes:['03']}] } } }, look_edits: {} }
}

it('replaces only scene 03, retires its old prop, preserves edits, and renders the verified report with mixed prompt Skills', async () => {
  const before = importDramaMasterTable(sample)
  const previousClock = before.assets.find(a => a.canonicalName === clock)!
  previousClock.name = '导演确认的母钟'
  const existingRoom = before.assets.find(a => a.canonicalName === room)!
  existingRoom.prompt = '美术手工修改的候车室'
  const added = revisedClock()
  const delegated = { mode: 'external', source: '摄影棚写词', fingerprint: '123abc' }
  added.meta.asset_prompt_profiles = { 道具资产: { 铜壳圆钟: delegated } }
  const { raw, script: updated } = mergeScopedAnalysis(initial,added,[units[2]],units,sample.meta.prompt_profile)
  expect(raw.meta).toMatchObject({ asset_prompt_profiles: { 道具资产: { 铜壳圆钟: delegated } } })
  const library = importDramaMasterTable(raw,before)
  expect(library.scenes.map(s => s.id)).toEqual(['01','02','03','04'])
  expect(library.assets.find(a => a.id === previousClock.id)).toMatchObject({ name: previousClock.name, archived: true })
  expect(library.assets.find(a => a.canonicalName === '铜壳圆钟')).toMatchObject({ archived: false, usages: [expect.objectContaining({sceneId:'03'})] })
  expect(library.assets.find(a => a.id === existingRoom.id)).toMatchObject({ prompt: existingRoom.prompt,
    states:[sample.asset_versions['场景资产'][room].states[0],{ label: '夜间空镜', scenes: ['03'] }] })
  expect((raw.assets as Record<string,string[][]>)['道具资产'].map(r => r[0])).not.toContain(clock)
  expect((await renderOriginalMasterTable(raw, updated)).sourceChecked).toBe(true)
})

it('retains a retired on-screen costume as the shared source for two other looks, including its original role ownership', async () => {
  const added = { ...structuredClone(sample), roles:[],rows:[],scene_index:[{sc:'01',scname:'候车室空镜',scenes:[room]}],
    source_check:{'01':[sample.source_check['01'][0]]},asset_versions:{},look_edits:{},
    assets:{人物资产:[],场景资产:[only('场景资产',room,'01')],道具资产:[]} }
  const freshScript = script.replace(units[0].text.trim(), 'SC01 候车室 夜 内\n空镜。')
  const freshUnits = splitBreakdownUnits(freshScript)
  const { raw, script: updated } = mergeScopedAnalysis(initial,added,[freshUnits[0]],freshUnits,sample.meta.prompt_profile)
  const library = importDramaMasterTable(raw)
  const base = library.assets.find(a => a.canonicalName === '林岚（灰色雨衣）')!
  expect(base).toMatchObject({ subjectId:'role:LIN', scope:'仅作参考',usages:[] })
  expect(library.assets.filter(a => a.dependencies.some(d => d.sourceId === base.id))).toHaveLength(2)
  expect(library.assets.find(a => a.canonicalName === '缺角红车票')?.states).toEqual([sample.asset_versions['道具资产']['缺角红车票'].states[1]])
  expect(updated).toContain('空镜。')
  expect(updated).not.toContain('平静地把一张缺角的红车票递给她')
  expect((await renderOriginalMasterTable(raw, updated)).sourceChecked).toBe(true)
})

it('accepts revised version details for a scene-local asset with the same name while retaining its edited prompt and ID', async () => {
  const previous = structuredClone(sample)
  previous.asset_versions['道具资产'][clock] = { family:'老式挂钟', variant:'铁壳' }
  const old = importDramaMasterTable(previous)
  const previousClock = old.assets.find(a => a.canonicalName === clock)!
  previousClock.prompt = '已确认的构图'
  const added = JSON.parse(JSON.stringify(revisedClock()).replaceAll('铜壳圆钟',clock))
  added.asset_versions['道具资产'] = { [clock]: { family:'站内时钟',variant:'铜壳' } }
  const { raw, script: updated } = mergeScopedAnalysis({...initial, raw: previous, sourceChecked:false, script:''},added,[units[2]],units,sample.meta.prompt_profile)
  const asset = importDramaMasterTable(raw,old).assets.find(a => a.id === previousClock.id)!
  expect(asset).toMatchObject({ subject:'站内时钟',variant:'铜壳',prompt:'已确认的构图', archived:false })
  expect(updated).toBe('')
  expect((await renderOriginalMasterTable(raw)).sourceChecked).toBe(false)
})
