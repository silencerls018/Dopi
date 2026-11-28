import { cliRecord as rec, cliArray as list, type MediaCliControl } from './mediaCliContract'
import { buildMediaArchetype } from './mediaCliSchema'
import { creativeModelKey, isCreativeProvider, type CreativeModel } from './creativeMediaContract'

const select = (key: string, label: string, values: string[], defaultValue: string): MediaCliControl => ({ key, label, type: 'select', options: values.map(value => ({ value, label: value })), defaultValue })
export function fixedCreativeCapabilities(provider: 'seko' | 'skywork'): CreativeModel[] {
  if (provider === 'seko') return [{ provider, id: 'story-workflow', name: '策划 → 确认 → 成片', kind: 'video', raw: {},
    modes: [{ id: 'story', label: '策划到成片（需确认策划）', slots: [], params: [], defaults: {} }] }]
  const params = [select('resolution', '分辨率', ['1K', '2K', '4K'], '2K'), select('aspect_ratio', '画幅', ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'], '1:1')]
  return [{ provider, id: 'image', name: '图片生成 / 编辑', kind: 'image', raw: {}, modes: [
    { id: 'create', label: '文字生图', slots: [], params, defaults: { resolution: '2K', aspect_ratio: '1:1' } },
    // The initial adapter accepts one edit source; this is an app limit, not an upstream model claim.
    { id: 'edit', label: '图片编辑', slots: [{ kind: 'image_ref', inputKey: 'media_cli_image_ref', label: '原图', min: 1, max: 1, asArray: true }], params, defaults: { resolution: '2K', aspect_ratio: '1:1' } },
  ] }]
}
export function flovaModelRows(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data.map(rec)
  const value = rec(data), rows = value.models ?? value.items
  if (!Array.isArray(rows)) throw new Error('Flova 模型目录格式尚未识别，保留原目录；请更新组件或查看官方项目。')
  return rows.map(rec)
}
export function flovaModelId(row: Record<string, unknown>) { return String(row.model_key || row.key || '') }
export function flovaModel(row: Record<string, unknown>, kind: 'image' | 'video', detail: Record<string, unknown>): CreativeModel | null {
  const key = flovaModelId(row)
  if (!key || row.disabled === true || row.available === false || detail.available === false || detail.disabled === true) return null
  // Flova exposes an Agent, not a direct model endpoint. Do not fabricate parameter schemas or reference limits.
  return { provider: 'flova', id: `${kind}:${key}`, name: `${String(row.name || row.display_name || key)} · Agent`, kind,
    modes: [{ id: 'agent', label: 'Agent 执行（文字任务）', slots: [], params: [], defaults: {} }], raw: { key, capabilities: detail } }
}
export function creativeMediaArchetype(modelKey: string, meta: unknown) {
  const model = rec(meta).creativeModel as CreativeModel | undefined
  if (!model || !isCreativeProvider(model.provider) || creativeModelKey(model) !== modelKey || !list(model.modes).length) return null
  return buildMediaArchetype(modelKey, model)
}
