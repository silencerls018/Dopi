import fs from 'node:fs'
import { materializeAssetToPath, toUrlList } from './dreaminaInputFiles'
import type { MediaCliMode, MediaCliModel, MediaCliSlot } from './mediaCliContract'
import { isRequestedRatioControl } from './requestedImageRatio'
export type MediaCliReference = { kind: 'image' | 'video' | 'audio'; role: MediaCliSlot['kind']; path: string }
export function validateMediaCliInputs(model: { provider: string; raw: Record<string, unknown>; kind: string }, mode: MediaCliMode, prompt: string, params: Record<string, unknown>) {
  if (!prompt.trim()) throw new Error('请输入生成描述。')
  const refs = mode.slots.flatMap(s => {
    const urls = toUrlList(params[s.inputKey])
    if (urls.length < s.min || urls.length > s.max) throw new Error(`${s.label}数量不符合当前模型要求。`)
    return urls.map(url => ({ role: s.kind, kind: s.kind === 'video_ref' ? 'video' as const : s.kind === 'audio_ref' ? 'audio' as const : 'image' as const, url }))
  })
  for (const key of ['image_ref', 'first_frame', 'last_frame', 'video_ref', 'audio_ref']) if (toUrlList(params[`media_cli_${key}`]).length && !mode.slots.some(s => s.inputKey === `media_cli_${key}`)) throw new Error('所选模式不接受该类型的参考素材。')
  if (mode.slots.length && !refs.length) throw new Error('此模式需要参考素材，请先连接素材。')
  const values: Record<string, unknown> = { ...mode.defaults }
  for (const c of mode.params) {
    let value = params[c.key]
    if (value === undefined || value === null || value === '') continue
    if (c.options.length && !isRequestedRatioControl(model.kind, c, value)) {
      const selected = c.options.find(o => String(o.value) === String(value))
      if (!selected) throw new Error(`${c.label}已不在当前模型的可用范围内，请重新选择。`)
      value = selected.value
    } else if (c.type === 'number') {
      value = Number(value)
      if (!Number.isFinite(value) || c.min !== undefined && Number(value) < c.min || c.max !== undefined && Number(value) > c.max || c.step && Math.abs((Number(value) - (c.min || 0)) / c.step - Math.round((Number(value) - (c.min || 0)) / c.step)) > 0.000001) throw new Error(`${c.label}超出当前模型范围。`)
    } else if (c.type === 'boolean' && typeof value !== 'boolean') throw new Error(`${c.label}必须是开关值。`)
    values[c.key] = value
  }
  if (model.provider === 'xiaoyunque') {
    const total = (model.raw.material_limits as { total_limit?: number })?.total_limit
    if (typeof total === 'number' && refs.length > total) throw new Error('参考素材总数超出当前模型限制。')
  }
  return { refs, values }
}
export async function materializeMediaCliInputs(refs: ReturnType<typeof validateMediaCliInputs>['refs'], projectId: string, temp: string): Promise<MediaCliReference[]> {
  const result: MediaCliReference[] = []
  for (const ref of refs) {
    const { filePath } = await materializeAssetToPath(ref.url, projectId, temp)
    if (!filePath || !fs.statSync(filePath).isFile()) throw new Error('参考素材无法读取。')
    result.push({ kind: ref.kind, role: ref.role, path: filePath })
  }
  return result
}
export function xiaoyunqueGenerationArgs(model: MediaCliModel, mode: MediaCliMode, prompt: string, values: Record<string, unknown>, refs: MediaCliReference[]): string[] {
  const args = [model.kind === 'image' ? 'generate-image' : 'generate-video', '--model', model.kind === 'image' ? model.name : String(model.raw.key), '--prompt', prompt, ...(mode.flags || [])]
  for (const key of ['ratio', 'resolution', 'duration', 'effort']) if (values[key] !== undefined && values[key] !== '') args.push(`--${key}`, String(values[key]))
  for (const ref of refs) args.push(`--${ref.kind}`, ref.path)
  return args
}
