import { sourceText } from '../i18n/uiText'
import { IMAGE_PORTRAIT_RATIOS } from '../shared/imagePortraitRatios'

type PromptControl = { key: string; label: string; type: 'select'; defaultValue: string; description: string; options: Array<{ value: string; label: string }> }

export const CODEX_IMAGE_PROMPT_NOTICE = '所选规格会自动写入生图提示词；属于期望要求，实际比例和像素尺寸以生成结果为准。'
export const CODEX_IMAGE_PROMPT_CONTROLS: PromptControl[] = [
  { key: 'codex_prompt_aspect_ratio', label: sourceText('preferredAspectRatio'), type: 'select', defaultValue: '', description: CODEX_IMAGE_PROMPT_NOTICE,
    options: [{ value: '', label: sourceText('nativeDefault') }, ...['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9', ...IMAGE_PORTRAIT_RATIOS].map(value => ({ value, label: value }))] },
  { key: 'codex_prompt_resolution', label: sourceText('preferredResolution'), type: 'select', defaultValue: '', description: CODEX_IMAGE_PROMPT_NOTICE,
    options: [{ value: '', label: sourceText('nativeDefault') }, ...['1K', '2K', '4K'].map(value => ({ value, label: value }))] },
]

export type CodexImagePromptPreferences = { aspectRatio?: string; resolution?: string }

/** These are prompt preferences, never native tool arguments or output-size guarantees. */
export function codexImagePromptPreferences(params: Record<string, unknown> = {}): CodexImagePromptPreferences {
  const preferences: CodexImagePromptPreferences = {}
  for (const [index, name] of ['aspectRatio', 'resolution'].entries()) {
    const control = CODEX_IMAGE_PROMPT_CONTROLS[index], value = params[control.key]
    if (value == null || value === '') continue
    if (!control.options.some(option => option.value === value)) throw new Error(`${control.label}不是支持的提示词选项，请重新选择。`)
    preferences[name as keyof CodexImagePromptPreferences] = value as string
  }
  return preferences
}

export function codexImagePreferenceInstruction(preferences: CodexImagePromptPreferences = {}): string {
  if (!preferences.aspectRatio && !preferences.resolution) return ''
  return [
    '\n用户在画布中选择的输出规格（请写入 imagegen 的 prompt，不要作为独立工具参数）：',
    ...(preferences.aspectRatio ? [`期望画幅比例：${preferences.aspectRatio}。`] : []),
    ...(preferences.resolution ? [`期望分辨率档位：${preferences.resolution}。`] : []),
    '如正文有冲突的输出规格，以这里的选择为准；其他内容要求不变。',
    '请在原生生图能力支持范围内尽量满足这些要求，以实际输出尺寸为准。不要通过缩放、裁剪或补边伪造达标，也不要因此追加生成或重试。',
  ].join('\n')
}
