import { VIDEO_TEMPLATE_HEADINGS } from './swsPromptLayout'
import type { VideoPromptReferenceAsset } from './videoPromptPackage'

export const videoTemplateAssets: VideoPromptReferenceAsset[] = [
  { asset_id: 'scene', name: '雨夜街道', reference_tag: '@雨夜街道', asset_type: 'scene', shot_ids: ['CUT-01', 'CUT-02'] },
  { asset_id: 'actor', name: '林夏', reference_tag: '@林夏', asset_type: 'character', shot_ids: ['CUT-01', 'CUT-02'] },
]

export function videoTemplatePrompt(durations: number[] = [4, 6]): string {
  let start = 0
  return [
    `${VIDEO_TEMPLATE_HEADINGS[0]}\n林夏在雨夜街口停下，转头望向空巷。`,
    `${VIDEO_TEMPLATE_HEADINGS[1]}\n- @雨夜街道：雨夜石板街道，窄巷通向路灯下的街口。\n- @林夏：林夏穿着深色雨衣，湿发贴在脸侧，站在街口。`,
    `${VIDEO_TEMPLATE_HEADINGS[2]}\n- 空气与天气效果：细雨穿过路灯，雨丝向街道斜落。\n- 场景元素与环境活动：路边树枝低垂，积水持续被雨滴击中。\n- 前景安排与空间层次：湿树枝靠近镜头前方，林夏在中景，窄巷在后景。`,
    `${VIDEO_TEMPLATE_HEADINGS[3]}\n- 固定要求：不要出现音乐，不要配乐\n- 跨镜头贯穿声 / Continuous Ambience：持续的雨声与远处车轮声。\n- 镜头专属声音 / Shot-specific Sound：\n${durations.map((_, index) => `  - 镜头${String(index + 1).padStart(2, '0')}：林夏脚步停下时，水面发出轻响。`).join('\n')}`,
    `${VIDEO_TEMPLATE_HEADINGS[4]}\n- 人物站位与空间关系 / Positions & Spatial Relationships：林夏站在街口，背后两米处为窄巷入口。\n- 轴线基准 / 180-Degree Rule：行动轴沿街道延伸，机位位于靠树一侧。\n- 视线基准 / Master Eye-lines：林夏视线朝向窄巷，屏幕右侧平视。`,
    ...durations.map((duration, index) => {
      const number = String(index + 1).padStart(2, '0')
      const timing = `- ${start}s–${start + duration}s（${duration}秒）`
      start += duration
      return [
        `镜头${number} / Shot ${number}`, timing,
        '- 镜头与景深 / Lens & Depth of Field：35mm镜头，浅景深，林夏清晰，前景树枝虚化。',
        '- 镜头构图与运动 / Framing & Camera Movement：',
        '  - 景别与构图：中景，林夏在画面左侧；前景：湿树枝；中景：林夏；后景：右后的窄巷。',
        '  - 镜头运动：轻微手持呼吸感，缓慢前推，在视线停住时结束推进。',
        ...(index === 0 ? ['  - 起幅参考：画面起幅首帧参考@首帧图片'] : []),
        '  - 落幅构图：林夏面部近景，湿树枝掠过画面边缘。',
        '- 人物动作与表演 / Character Action & Performance：林夏停下脚步，抬头望向窄巷，眉间收紧，视线固定。',
        '- 照明设计 / Lighting Design：',
        '  - 基础布光：暖色硬侧光照亮半边面部，冷色轮廓光分离肩部与背景。',
        '  - 光影状态与变化：车灯扫过积水后退出画面，暖色侧光稳定保持。',
      ].join('\n')
    }),
  ].join('\n\n')
}

export function videoTemplatePackage(prompt = videoTemplatePrompt(), durations = [4, 6]) {
  const shotIds = durations.map((_, index) => `CUT-${String(index + 1).padStart(2, '0')}`)
  return {
    schema: 'final-video-prompts/v3', script_title: '雨夜', first_actor: '林夏', staging_assets: [],
    shots: durations.map((duration_seconds, index) => ({ shot_id: shotIds[index], duration_seconds, audible_speaker: '' })),
    variants: { '30s': [{ unit_id: '30s-001', shot_ids: shotIds,
      duration_seconds: durations.reduce((sum, duration) => sum + duration, 0), audible_speakers: [] as string[], prompt }] },
  }
}
