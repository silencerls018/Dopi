// 病模型沉底/灰化的判定（2026-07-30 拍板）。核心是**别误伤**：下拉一条 = 去重后的模型，
// 底下可能挂 2-4 家供应商；只要还有一家健康就该走那家、整条不算病。
// 判据以 AilingProbe 注入 → 纯函数直测，不引 React 测试库、不碰 localStorage。
import { describe, expect, it } from 'vitest'
import {
  buildModelSelectOptions,
  buildProviderSelectOptions,
  pickHealthiestProvider,
  resolveProviderSelectValue,
} from './useDedupedModelSelect'
import { dedupeModelOptions } from '../../config/modelIdentity'
import type { ModelOption } from '../../config/models'

function option(modelKey: string, vendor: string, label: string): ModelOption {
  return { value: `${vendor}:${modelKey}`, label, modelKey, vendor, kind: 'image' } as ModelOption
}
const ailing = (...keys: string[]) => (modelKey: string) => keys.includes(modelKey)
const healthy = () => false

describe('buildModelSelectOptions — 病模型沉底 + 灰化', () => {
  it('LibTV 来源只显示短名，不让接入说明挤占模型名称', () => {
    const libtv = option('lib-image-2', 'libtv-live', 'LibTV · Lib Image')
    libtv.vendorName = 'LibTV / Live TV（无线画布）'
    const view = buildModelSelectOptions(dedupeModelOptions([libtv]), healthy)

    expect(view[0].trailing).toBe('LibTV')
  })

  it('全家都病 → 沉到最后 + 灰化 + 右侧标注换成「最近多次失败」', () => {
    const deduped = dedupeModelOptions([
      option('imagen-4.0-apimart', 'apimart', 'Imagen 4'),
      option('z-image-turbo', 'apimart', 'Z-Image Turbo'),
    ])
    const view = buildModelSelectOptions(deduped, ailing('imagen-4.0-apimart'))

    const last = view[view.length - 1]
    expect(last.label).toBe('Imagen 4')
    expect(last.dimmed).toBe(true)
    expect(last.trailing).toBe('最近多次失败')
    expect(last.trailingTone).toBe('danger')
    // 健康的保持原序、不被打标、仍显示厂商名。
    expect(view[0].label).toBe('Z-Image Turbo')
    expect(view[0].dimmed).toBeUndefined()
    expect(view[0].trailing).toBe('APIMart')
  })

  it('多家里只病一家 → 整条**不算病**（否则「N 家」里一家挂就误伤整个模型）', () => {
    const deduped = dedupeModelOptions([
      option('nano-banana-apimart', 'apimart', 'Nano Banana'),
      option('nano-banana-kie', 'kie', 'Nano Banana'),
    ])
    const view = buildModelSelectOptions(deduped, ailing('nano-banana-apimart'))

    expect(view).toHaveLength(1)
    expect(view[0].dimmed).toBeUndefined()
    expect(view[0].trailing).toBe('2 家')
  })

  it('全healthy 时顺序与打标一律不动（避让机制不该影响常态）', () => {
    const deduped = dedupeModelOptions([option('a', 'apimart', 'A'), option('b', 'kie', 'B')])
    const view = buildModelSelectOptions(deduped, healthy)
    expect(view.map((o) => o.label)).toEqual(['A', 'B'])
    expect(view.some((o) => o.dimmed)).toBe(false)
  })
})

describe('模型收藏置顶', () => {
  it('收藏优先，同组保持原有顺序，取消收藏恢复排序', () => {
    const models = dedupeModelOptions([
      option('a', 'apimart', 'A'), option('b', 'kie', 'B'),
      option('c', 'apimart', 'C'), option('d', 'kie', 'D'),
    ])
    const view = buildModelSelectOptions(models, healthy, ['d', 'b', 'removed-model'])
    expect(view.map(model => model.label)).toEqual(['B', 'D', 'A', 'C'])
    expect(view.map(model => model.favorite)).toEqual([true, true, false, false])
    expect(buildModelSelectOptions(models, healthy, []).map(model => model.label)).toEqual(['A', 'B', 'C', 'D'])
  })

  it('同一模型的多家 API 共用收藏，供应商仍按原规则解析', () => {
    const models = dedupeModelOptions([
      option('other', 'apimart', 'Other'),
      option('banana-relay', 'kie', 'Nano Banana'),
      option('banana-official', 'google', 'Nano Banana'),
    ])
    const view = buildModelSelectOptions(models, healthy, ['nano banana'])
    expect(view[0]).toMatchObject({ label: 'Nano Banana', favorite: true, trailing: '2 家' })
    expect(view).toHaveLength(2)
    expect(pickHealthiestProvider(models[1], healthy)?.vendor).toBe('google')
  })

  it('收藏的失败模型仍在前面且保留失败提示', () => {
    const models = dedupeModelOptions([option('a', 'apimart', 'A'), option('b', 'kie', 'B')])
    const view = buildModelSelectOptions(models, ailing('b'), ['b'])
    expect(view[0]).toMatchObject({ label: 'B', favorite: true, dimmed: true, trailingTone: 'danger' })
    expect(view[0].trailing).toBe('最近多次失败')
  })
})

describe('pickHealthiestProvider — 换家优先于换模型', () => {
  it('跳过病供应商，落到健康那家', () => {
    const [model] = dedupeModelOptions([
      option('nano-banana-apimart', 'apimart', 'Nano Banana'),
      option('nano-banana-kie', 'kie', 'Nano Banana'),
    ])
    expect(pickHealthiestProvider(model, ailing('nano-banana-apimart'))?.vendor).toBe('kie')
  })

  it('全病也绝不空选：用户明知故选时仍回退到某一家', () => {
    const [model] = dedupeModelOptions([option('only', 'apimart', '独苗')])
    expect(pickHealthiestProvider(model, ailing('only'))?.option.value).toBe('apimart:only')
  })
})

describe('供应商锁定寻址 — 同名 modelKey 跨厂商不撞值（2026-07-31 群反馈）', () => {
  // 两个中转站提供**同名** modelKey（option.value 相同）——裸 value 当下拉值会撞。
  const sameKey = (vendor: string): ModelOption =>
    ({ value: 'gpt-image-2', label: 'GPT Image 2', modelKey: 'gpt-image-2', vendor, kind: 'image' }) as ModelOption

  it('buildProviderSelectOptions：两家各一项且 value 互不相同', () => {
    const [model] = dedupeModelOptions([sameKey('relay-b'), sameKey('relay-a')])
    const opts = buildProviderSelectOptions(model)
    expect(opts).toHaveLength(2)
    expect(new Set(opts.map((o) => o.value)).size).toBe(2)
  })

  it('resolveProviderSelectValue：按节点存的 vendor 显示锁定那家，不再永远显示首家', () => {
    const [model] = dedupeModelOptions([sameKey('relay-b'), sameKey('relay-a')])
    const opts = buildProviderSelectOptions(model)
    const valueA = resolveProviderSelectValue(model, 'gpt-image-2', 'relay-a')
    const valueB = resolveProviderSelectValue(model, 'gpt-image-2', 'relay-b')
    expect(valueA).not.toBe(valueB)
    expect(opts.some((o) => o.value === valueA)).toBe(true)
    expect(opts.some((o) => o.value === valueB)).toBe(true)
    // vendor 缺省（旧数据）→ 回退首家，不落空。
    expect(resolveProviderSelectValue(model, 'gpt-image-2')).toBe(valueB)
  })
})
