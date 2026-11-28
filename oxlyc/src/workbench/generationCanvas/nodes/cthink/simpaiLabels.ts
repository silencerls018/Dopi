import { uiText } from '../../../../../electron/i18n/uiText'
import type { SimpaiPreset } from '../../../../desktop/simpaiBridgeTypes'
import { cthinkText } from './cthinkText'

const LABELS: Record<string, string> = {
  Prompt: '提示词',
  'Positive Prompt': '正向提示词',
  'Negative Prompt': '负向提示词',
  'Random Seed': '随机种子',
  Seed: '种子',
  'Prompt 2': '提示词 2',
  Theme: '主题',
  'Aspect Ratio': '画面比例',
  'Canvas Image': '画布图片',
  'Input Image': '输入图片',
  'Source Image': '源图片',
  'Reference Video': '参考视频',
  'Additional Reference Video': '附加参考视频',
  'Scene Video': '场景视频',
  'Scene Audio': '场景音频',
  'Scene Audio 2': '场景音频 2',
  'Scene Audio 3': '场景音频 3',
  'SAM3 Input Video': 'SAM3 输入视频',
  'SAM3 Mask Video': 'SAM3 遮罩视频',
  'Match original colors': '匹配原始颜色',
  'Convert Image 2 to pose': '将图片 2 转为姿势',
  'Batch Size[larger uses more VRAM,only CPU offload mode]': '批量大小（越大占用显存越多，仅 CPU 卸载模式）',
  'Block Swap [larger uses more VRAM]': '块交换（数值越大占用显存越多）',
  'Video Duration(s)': '视频时长（秒）',
  'Duration limit (seconds) [0 = no limit]': '时长限制（秒，0 表示不限）',
  'Actual output FPS [higher uses more resources]': '实际输出帧率（越高越耗资源）',
  'Output FPS [RIFE when higher than generation FPS]': '输出帧率（高于生成帧率时使用 RIFE）',
  'Enable frame interpolation': '启用补帧',
  'Disable Subtitle': '禁用字幕',
  'Enhancement strength': '增强强度',
  'Redraw strength': '重绘强度',
  'Upscale factor': '放大倍数',
  'Audio Shift': '音频偏移',
  'Video Shift': '视频偏移',
  'Merge Original Audio': '合并原始音频',
  'Original Audio / Generate Audio': '原始音频 / 生成音频',
  'Reference image strength': '参考图强度',
  'Reference fidelity boost': '参考保真增强',
  'First reference fidelity boost': '首张参考图保真增强',
  'Draw face': '绘制面部',
  'Draw hands': '绘制双手',
  'Draw feet (SDPose only)': '绘制双脚（仅 SDPose）',
  'Thicken skeleton': '加粗骨架',
  'Pose strength': '姿势强度',
  'Pose influence end': '姿势影响结束位置',
  'Mask expansion': '遮罩扩展',
  'Mask Fill Hole': '填补遮罩孔洞',
  'Outpaint Up (%)': '向上扩图（%）',
  'Outpaint Down (%)': '向下扩图（%）',
  'Outpaint Left (%)': '向左扩图（%）',
  'Outpaint Right (%)': '向右扩图（%）',
  'Flux2-Klein Pose Editor': 'Flux2-Klein 姿势编辑器',
  'QwenPose Editor': 'Qwen 姿势编辑器',
  'Wan-SCAIL2 Mode': 'Wan-SCAIL2 模式',
  'Base Model': '基础模型',
  Refiner: '精修模型',
  'Upscale Model': '放大模型',
  Weight: '权重',
  None: '无',
  Original: '原始',
  Auto: '自动',
  Disabled: '禁用',
  Enabled: '启用',
}

export function bilingualLabel(value: unknown, translations?: Record<string, string>): string {
  const english = String(value ?? '').trim()
  if (!english) return ''
  const chinese = translations?.[english] || LABELS[english]
  return cthinkText(chinese ? `${chinese} / ${english}` : english)
}

export function bilingualChoice(value: unknown, translations?: Record<string, string>): string {
  const raw = String(value ?? '')
  const split = raw.split('|')
  const display = split.at(-1) || raw
  return bilingualLabel(display, translations)
}

export type SimpaiGroupKey = 'image' | 'video' | 'audio' | 'tool'

export const SIMPAI_GROUPS: Array<{ key: SimpaiGroupKey; label: string }> = [
  { key: 'image', get label() { return uiText('images') } },
  { key: 'video', get label() { return uiText('video2') } },
  { key: 'audio', get label() { return uiText('audio4') } },
  { key: 'tool', get label() { return uiText('tools') } },
]

export function presetGroup(preset: SimpaiPreset): SimpaiGroupKey {
  const searchable = `${preset.name || ''} ${preset.display_name || ''} ${preset.task_method || ''}`
  if (
    /tool|studio|depth|mask|pose|face.?swap|remover|upscale|outpaint|restore|retouch|relight|expression|interpolat|super.?resolution|audio.?effect/i.test(
      searchable,
    )
  )
    return 'tool'
  const type = String(preset.engine_type || preset.media_capability?.output_type || '').toLowerCase()
  if (type === 'image') return 'image'
  if (type === 'video') return 'video'
  if (type === 'audio') return 'audio'
  return 'tool'
}
