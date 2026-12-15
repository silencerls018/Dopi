import { describe, expect, it } from 'vitest'
import { diagnoseSwsPromptLayout, parseSwsPromptLayout, VIDEO_TEMPLATE_HEADINGS, VIDEO_TEMPLATE_HANDHELD, VIDEO_TEMPLATE_LEGACY_HANDHELD } from './swsPromptLayout'
import { parseFinalVideoPromptPackage, validateVideoPromptUnit, type VideoPromptPackageIssue } from './videoPromptPackage'
import { videoTemplateAssets, videoTemplatePackage, videoTemplatePrompt } from './videoPromptTemplateFixtures'

const preflight = (prompt: string, extra = {}) => validateVideoPromptUnit({
  prompt, durationSeconds: 10, shotIds: ['CUT-01', 'CUT-02'], referenceAssets: videoTemplateAssets, ...extra,
})

describe('authored video prompt template', () => {
  it('parses the exact directory and its environment with inferred single/multi mode', () => {
    const multi = parseSwsPromptLayout(videoTemplatePrompt())!
    expect(multi.template).toBe('video-prompt-template/v2')
    expect(multi.mode).toBe('multi')
    expect(multi.sections.slice(0, 5).map(section => section.heading)).toEqual(VIDEO_TEMPLATE_HEADINGS)
    expect(multi.environment?.body).toContain('前景安排与空间层次')
    expect(multi.timing).toHaveLength(2)
    expect(parseSwsPromptLayout(videoTemplatePrompt([10]))?.mode).toBe('single')
  })

  it('accepts Markdown heading decoration without adding module headers', () => {
    const decorated = videoTemplatePrompt().split('\n').map(line =>
      (VIDEO_TEMPLATE_HEADINGS as readonly string[]).includes(line) || /^镜头\d+ /u.test(line) ? `### ${line}` : line).join('\n')
    expect(parseSwsPromptLayout(decorated)?.template).toBe('video-prompt-template/v2')
    expect(preflight(decorated)).toEqual([])
  })

  it.each([
    ['missing environment leaf', (prompt: string) => prompt.replace(/^- 空气与天气效果：.*\n/mu, '')],
    ['changed directory order', (prompt: string) => prompt.replace('剧情概述 / Scene Summary', '声音 / AUDIO')],
    ['missing movement', (prompt: string) => prompt.replace(/^ {2}- 镜头运动：.*\n/mu, '')],
    ['unknown time-line suffix', (prompt: string) => prompt.replace('0s–4s（4秒）', '0s–4s（4秒）固定机位。')],
    ['nonconsecutive shot', (prompt: string) => prompt.replace('镜头02 / Shot 02', '镜头03 / Shot 03')],
    ['extra start frame', (prompt: string) => prompt.replace('镜头02 / Shot 02', '镜头02 / Shot 02\n起幅参考：画面起幅首帧参考@首帧图片')],
    ['missing light design', (prompt: string) => prompt.replace(/^ {2}- 基础布光：.*\n/mu, '')],
  ])('rejects %s as structural omissions rather than creative quality', (_, transform) => {
    const invalid = transform(videoTemplatePrompt())
    expect(parseSwsPromptLayout(invalid)).toBeNull()
    expect(diagnoseSwsPromptLayout(invalid)?.code).toBe('video_unit_prompt_layout')
  })

  it('reads new time-only headers and both saved handheld formats without changing movement', () => {
    const current = videoTemplatePrompt()
    for (const suffix of ['', VIDEO_TEMPLATE_HANDHELD, VIDEO_TEMPLATE_LEGACY_HANDHELD]) {
      const prompt = current.replace(/(^- \d+s–\d+s（\d+秒）)$/gmu, `$1${suffix}`)
      expect(parseSwsPromptLayout(prompt)?.timing).toHaveLength(2)
      expect(preflight(prompt)).toEqual([])
    }
  })

  it('keeps the real local time ranges and excludes only the program first-frame tag', () => {
    expect(preflight(videoTemplatePrompt())).toEqual([])
    const issues: VideoPromptPackageIssue[] = []
    const prompt = videoTemplatePrompt()
    const parsed = parseFinalVideoPromptPackage(JSON.stringify(videoTemplatePackage(prompt)), issues, 'template', videoTemplateAssets)
    expect(issues).toEqual([expect.objectContaining({ code: 'video_unit_target_duration', severity: 'warning' })])
    expect(parsed?.variants['30s'][0].prompt).toBe(prompt)
    expect(parsed?.variants['30s'][0].prompt).toContain('0s–4s（4秒）')
    expect(parsed?.variants['30s'][0].prompt).toContain('4s–10s（6秒）')
  })

  it('rejects incorrect ranges and durations even with approved structured timing', () => {
    expect(preflight(videoTemplatePrompt().replace('4s–10s（6秒）', '5s–10s（5秒）'), { structuredTiming: true })
      .map(issue => issue.code)).toContain('video_unit_timing_not_local')
    expect(preflight(videoTemplatePrompt().replace('4s–10s（6秒）', '4s–10s（3秒）'), { structuredTiming: true })
      .map(issue => issue.code)).toContain('video_unit_timing_mismatch')
  })

  it('rejects role/context instructions while preserving exact quoted dialogue', () => {
    const prompt = videoTemplatePrompt()
    for (const instruction of ['摄影指导在导演的基准下推进。', '承接上一镜。', '承接之前的表演。']) {
      expect(preflight(prompt + `\n${instruction}`).map(issue => issue.code)).toContain('video_unit_context_leak')
    }
    expect(preflight(prompt.replace('眉间收紧，', '林夏说：“导演让我承接上一镜。”眉间收紧，'))).toEqual([])
    expect(preflight(prompt.replace('林夏在雨夜街口停下，转头望向空巷。', '名叫导演的男子在街口停下，摄影机摆在路边。'))).toEqual([])
  })

  it('accepts variable reference counts but requires a scene and refuses unknown real assets', () => {
    const prompt = videoTemplatePrompt()
    expect(preflight(prompt.replace('@林夏：', '@陌生人：')).map(issue => issue.code)).toContain('video_unit_reference_unknown')
    expect(preflight(prompt.replace(/^- @雨夜街道：.*\n/mu, '')).map(issue => issue.code)).toContain('video_unit_scene_reference_missing')
    expect(preflight(prompt.replace('- @雨夜街道：', '- 场景：@雨夜街道，说明：').replace('- @林夏：', '- 人物：@林夏，说明：')).map(issue => issue.code)).toContain('video_unit_reference_line_format')
  })
})
