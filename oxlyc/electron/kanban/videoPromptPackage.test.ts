import { describe, expect, it } from 'vitest'
import { parseFinalVideoPromptPackage, validateVideoPromptUnit, type VideoPromptPackageIssue } from './videoPromptPackage'
import { videoTemplateAssets, videoTemplatePackage, videoTemplatePrompt } from './videoPromptTemplateFixtures'

function parse(value: unknown, assets = videoTemplateAssets) {
  const issues: VideoPromptPackageIssue[] = []
  const result = parseFinalVideoPromptPackage(JSON.stringify(value), issues, 'current-package', assets)
  return { result, issues: issues.filter(issue => issue.severity !== 'warning'), warnings: issues.filter(issue => issue.severity === 'warning') }
}
const codes = (value: unknown) => parse(value).issues.map(i => i.code)
describe('sole current video package', () => {
  it('keeps exact concise multi-shot prose and optical specifications', () => {
    const value = videoTemplatePackage()
    const { result, issues } = parse(value)
    expect(issues).toEqual([])
    expect(result?.variants['30s'][0].prompt).toBe(value.variants['30s'][0].prompt)
    expect(result?.variants['15s']).toBeUndefined()
  })
  it.each(['final-video-prompts/v1','final-video-prompts/v2'])('rejects retired schema %s', schema => {
    expect(codes({ ...videoTemplatePackage(), schema })).toContain('video_result_schema')
  })
  it('rejects old SWS and incomplete bodies instead of converting them', () => {
    for (const body of ['## 模块一：一镜到底形式/Single Take\n旧正文','当前有效参考素材 / ACTIVE REFERENCES\n@雨夜街道','只有一句话']) {
      expect(parse(videoTemplatePackage(body)).result).toBeNull()
    }
  })
  it('rejects multiple current variants and cross-version reuse', () => {
    const value = videoTemplatePackage()
    const units = value.variants['30s']
    expect(codes({ ...value, variants: { ...value.variants, '15s': units } })).toContain('video_variants')
    const reused = { ...units[0], reuse_prompt_from: '15s-001' }
    expect(codes({ ...value, variants: { '30s': [reused] } })).toContain('video_unit_keys')
  })
  it.each([0,-1,10.5])('rejects a unit without positive integer timing: %s', n => {
    expect(parse(videoTemplatePackage(videoTemplatePrompt([n]),[n])).result).toBeNull()
  })
  it.each([4,31,65])('preserves complete action outside the former clip limits: %s', n => {
    const checked=parse(videoTemplatePackage(videoTemplatePrompt([n]),[n]))
    expect(checked.result?.variants['30s'][0].duration_seconds).toBe(n)
    expect(checked.warnings.some(issue=>issue.code==='video_unit_target_duration')).toBe(true)
  })
  it.each([15,30,45])('accepts one selected target %s and keeps the actual duration', target => {
    const value=videoTemplatePackage(videoTemplatePrompt([18]),[18])
    const checked=parse({...value,target_duration_seconds:target,variants:{[`${target}s`]:value.variants['30s']}})
    expect(checked.issues).toEqual([])
    expect(Object.keys(checked.result!.variants)).toEqual([`${target}s`])
    expect(checked.result!.target_duration_seconds).toBe(target)
    expect(checked.result!.variants[`${target}s`][0].duration_seconds).toBe(18)
    expect(checked.result!.delivery_warnings?.[0]).toContain('实际 18 秒')
  })
  it('infers the saved single target and rejects conflicting or invalid targets', () => {
    const value=videoTemplatePackage()
    const single={...value,variants:{'15s':value.variants['30s']}}
    expect(parse(single).result?.target_duration_seconds).toBe(15)
    for(const target of [30,0,15.5,'15'])expect(parse({...single,target_duration_seconds:target}).result).toBeNull()
    expect(parse({...value,variants:{'15.5s':value.variants['30s']}}).result).toBeNull()
  })
  it('keeps exact dotted and middle-dot asset names across the shared grammar', () => {
    const name='深眸·茶室.内景｜日'
    const prompt=videoTemplatePrompt().replaceAll('@雨夜街道',`@${name}`)
    const assets=structuredClone(videoTemplateAssets);assets[0].name=name;assets[0].reference_tag=`@${name}`
    expect(parse(videoTemplatePackage(prompt),assets).issues).toEqual([])
  })
  it('rejects mismatched unit duration and reordered shot coverage', () => {
    const value=videoTemplatePackage(); value.variants['30s'][0].duration_seconds=11
    expect(codes(value)).toContain('video_unit_duration')
    value.variants['30s'][0].duration_seconds=10; value.variants['30s'][0].shot_ids.reverse()
    expect(parse(value).result).toBeNull()
  })
  it('supports alternating voices without splitting the generation unit', () => {
    const value=videoTemplatePackage(); value.shots[0].audible_speaker='甲'; value.shots[1].audible_speaker='乙'
    value.variants['30s'][0].audible_speakers=['甲','乙']
    expect(parse(value).issues).toEqual([])
    value.variants['30s'][0].audible_speakers=['甲']
    expect(codes(value)).toContain('video_unit_speaker')
  })
  it('checks local timing against the supplied shot durations', () => {
    const value=videoTemplatePackage(); value.variants['30s'][0].prompt=value.variants['30s'][0].prompt.replace('4s–10s','5s–11s')
    expect(parse(value).result).toBeNull()
  })
  it('warns about context instructions and preserves quoted literal dialogue', () => {
    const prompt=videoTemplatePrompt()
    expect(parse(videoTemplatePackage(prompt.replace('缓慢前推','承接上一镜缓慢前推'))).result).not.toBeNull()
    expect(parse(videoTemplatePackage(prompt.replace('眉间收紧，视线固定。','眉间收紧，低声说：“摄影指导，等3秒，上一镜结束了。”'))).result).not.toBeNull()
  })
  it('rejects unknown, duplicated and misplaced visual tags', () => {
    const prompt=videoTemplatePrompt()
    expect(codes(videoTemplatePackage(prompt.replace('@林夏：','@陌生人：')))).toContain('video_unit_reference_unknown')
    expect(codes(videoTemplatePackage(prompt+'\n@林夏'))).toContain('video_unit_reference_duplicate')
    expect(codes(videoTemplatePackage(prompt+'\n@新道具'))).toContain('video_unit_reference_outside_active')
  })
  it('keeps unit identity and asset names in inactive and missing reference errors', () => {
    const assets=structuredClone(videoTemplateAssets);assets[0].shot_ids=['elsewhere']
    const checked=parse(videoTemplatePackage(),assets)
    expect(checked.issues.some(i=>i.code==='video_unit_reference_inactive'&&i.message.includes('30s-001')&&i.message.includes('@雨夜街道'))).toBe(true)
  })
  it('accepts concise text settings without requiring fake assets', () => {
    const prompt=videoTemplatePrompt().replace(/- @雨夜街道：.*\n/u,'- scene（文字设定）：石板街口。\n').replace(/- @林夏：.*\n/u,'- character（文字设定）：雨衣女子。\n')
    expect(parse(videoTemplatePackage(prompt),[]).issues).toEqual([])
  })
  it('uses a real allowlist only when supplied and rejects malformed manifests without crashing', () => {
    const input={prompt:videoTemplatePrompt(),durationSeconds:10,shotIds:['CUT-01','CUT-02'],structuredTiming:true}
    expect(validateVideoPromptUnit(input)).toEqual([])
    expect(validateVideoPromptUnit({...input,referenceAssets:[]})).toEqual([])
    const malformed = [structuredClone(videoTemplateAssets[0])]
    Reflect.deleteProperty(malformed[0], 'shot_ids')
    expect(()=>validateVideoPromptUnit({...input,referenceAssets:malformed})).not.toThrow()
    expect(validateVideoPromptUnit({...input,referenceAssets:malformed}).length).toBeGreaterThan(0)
  })
  it('rejects independent camera coordination and missing foreground/midground/background', () => {
    const prompt=videoTemplatePrompt()
    expect(parse(videoTemplatePackage(prompt.replace('- 人物动作与表演 / Character Action & Performance：','- 表演提示与镜头配合 / Performance Cues & Camera Coordination：'))).result).toBeNull()
    expect(parse(videoTemplatePackage(prompt.replace('中景：林夏','主体：林夏'))).result).toBeNull()
  })
})
