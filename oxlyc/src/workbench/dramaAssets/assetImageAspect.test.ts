import { expect, it } from 'vitest'
import { chooseStudioText } from '../../../electron/shared/drama/studioPrompt'
import type { DynamicModelControl } from '../generationCanvas/nodes/controls/parameterControlModel'
import type { DramaAsset } from './model'
import { frameStudioDraft, framedWriting, planAssetAspects } from './assetImageAspect'

function picker(key: string, ...values: string[]): DynamicModelControl {
  return { key, label: key, type: 'select', binding: 'parameter', options: values.map(value => ({ value, label: value })) }
}
const assets = [{ id: 'A', category: 'character' }, { id: 'B', category: 'scene' }, { id: 'C', category: 'prop' }] as const
const options = [picker('ratio', 'auto', '1:1', '9:16', '16:9', '21:9'), picker('resolution', '1K', '2K')]

it('chooses one supported ratio per asset and does not reuse the previous canvas ratio', () => {
  const plan = planAssetAspects([...assets], () => options, { ratio: '1:1' })
  expect(plan.byAsset).toEqual({ A: { ratio: '9:16' }, B: { ratio: '21:9' }, C: { ratio: '16:9' } })
  expect(plan.message).toContain('人物 9:16 · 场景 21:9 · 道具 16:9')
  expect(plan.overrides.size).toBe(0)
  expect(planAssetAspects([assets[1]], () => options, { ratio: '9:16' }).first).toEqual({ ratio: '21:9' })
})

it('chooses the nearest supported value separately for a reference mode and explains the fallback', () => {
  const reference: DynamicModelControl = { ...picker('native_aspect_ratio'), options: [
    { value: 'tall', label: '3:4' }, { value: 'wide', label: '16:9' },
  ] }
  const plan = planAssetAspects([...assets], index => index === 0 ? options : [reference], {})
  expect(plan.byAsset).toEqual({ A: { ratio: '9:16' }, B: { native_aspect_ratio: 'wide' }, C: { native_aspect_ratio: 'wide' } })
  expect(plan.overrides.get('B')).toBe('16:9')
  expect(plan.message).toContain('不支持 21:9，已选 16:9')
  const manual = planAssetAspects([...assets], index => index === 0 ? options : [reference],
    { ratio: '1:1', native_aspect_ratio: 'wide' }, 'native_aspect_ratio')
  expect(manual.byAsset?.A).toEqual({ ratio: '16:9' })
  expect(manual.byAsset?.B).toEqual({ native_aspect_ratio: 'wide' })
  const pixels = planAssetAspects([assets[1]], () => [picker('size', '1024x1024', '1536x1024')], {})
  expect(pixels.first).toEqual({ size: '1536x1024' })
  expect(pixels.overrides.get('B')).toBe('3:2')
  const missing = planAssetAspects([assets[0]], () => [picker('image_size', '1K', '2K')], {})
  expect(missing.first).toEqual({})
  expect(missing.message).toContain('画幅由模型决定')
})

it('honors explicit controls and base image shape without overwriting an automatic or special mode', () => {
  const manual = planAssetAspects([...assets], () => options, { ratio: '1:1' }, 'ratio', 16 / 9)
  expect(manual.first).toEqual({ ratio: '1:1' })
  expect(manual.byAsset).toBeUndefined()
  expect([...manual.overrides.values()]).toEqual(['1:1', '1:1', '1:1'])
  const reference = planAssetAspects([assets[0]], () => options, {}, undefined, 16 / 9)
  expect(reference.first).toEqual({ ratio: '16:9' })
  expect(reference.overrides.get('A')).toBe('16:9')
  expect(planAssetAspects([...assets], () => options, { ratio: 'auto' }, 'ratio').first).toEqual({ ratio: 'auto' })
  expect(planAssetAspects([], () => options, { ratio: '21:9' }).first).toBeUndefined()
})

it('keeps the displayed template synchronized without modifying plain drafts or a user Skill', () => {
  const subject = 'film still. Drama. "A bell" --ar 16:9 --v 9'
  const asset = { ...assets[2], prompt: subject, sourcePrompt: subject } as DramaAsset
  const original = { prompt: subject, profile: { mode: 'builtin' as const, source: 'prompt-skill', fingerprint: '' } }
  const framed = framedWriting(original, asset, '4:3')
  expect(framed.prompt).toContain('--ar 4:3 --v 9')
  expect(original.prompt).toBe(subject)
  expect(framedWriting({ ...original, profile: { ...original.profile, mode: 'external' } }, asset, '4:3').prompt).toBe(subject)
  expect(framedWriting({ ...original, profile: { mode: 'asset', source: '本次手动编辑', fingerprint: '' } }, asset, '4:3').prompt).toBe(subject)
  const entry = { text: subject, state: '', label: '内置', skill: '', structured: true }
  asset.studio = chooseStudioText(undefined, '', '', entry)
  const saved = { prompt: subject, promptSkillId: '', profile: { mode: 'asset', source: '本次手动编辑', fingerprint: '' } } as const
  expect(framedWriting(saved, asset, '4:3', '').prompt).toBe(framed.prompt)
  expect(framedWriting(saved, asset, '4:3', 'custom').prompt).toBe(subject)
  asset.studio = chooseStudioText(undefined, '', '', { ...entry, structured: false })
  expect(framedWriting(saved, asset, '4:3', '').prompt).toBe(subject)
  const draft = { C: subject }
  const seed = { id: 'C', prompt: subject, filmTemplate: true }
  frameStudioDraft(draft, asset, seed, '4:3')
  expect(draft.C).toBe(framed.prompt)
  draft.C = subject + ' changed'
  frameStudioDraft(draft, asset, seed, '4:3')
  expect(draft.C).toBe(subject + ' changed')
})
