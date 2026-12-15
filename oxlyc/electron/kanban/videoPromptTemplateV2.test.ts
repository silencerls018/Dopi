import { describe, expect, it } from 'vitest'
import { parseSwsPromptLayout, swsSoundValid, VIDEO_TEMPLATE_V2_PARTS } from './swsPromptLayout'
import { parseFinalVideoPromptPackage, validateVideoPromptUnit } from './videoPromptPackage'
import { finalPromptArtifacts, parseFinalPromptResult } from './promptExport'
import { videoTemplateAssets, videoTemplatePackage, videoTemplatePrompt } from './videoPromptTemplateFixtures'
import { videoTemplateV2Prompt } from './videoPromptTemplateV2Fixtures'
import { composeCrewPrompts, type CrewSources } from '../capabilityCore/crewPromptComposer'
import { validateSubmission } from '../capabilityCore/crewDeliveryContract'
import { CREW_COMPACT_PARTS, CREW_WORLD_FIELDS, CREW_WORLD_START, CREW_WORLD_END } from '../shared/crewPromptPresentation'
import { CREW_EDITABLE_SOUND_POLICY, CREW_SOUND_POLICY, CREW_SOUND_POLICY_FIELD } from '../shared/crewSoundPolicy'

const validate = (prompt: string) => validateVideoPromptUnit({
  prompt, durationSeconds: 10, shotIds: ['CUT-01', 'CUT-02'], referenceAssets: videoTemplateAssets,
})

describe('video template presentation compatibility', () => {
  it('reads the actual composer output with text-only or bound first-frame openings', () => {
    const sources: CrewSources = {
      director: { role: 'director', revision: 1, payload: { templateVersion: 2, planVersion: 'plan', parentShotIds: ['D1'],
        contexts: [{ id: 'C1', title: '门口', air: '无', score: '无', ambience: '门外风声', positions: '甲站在门内，乙在门外。', axis: '以门槛为轴，摄影机在室内一侧。', eyelines: '甲看向画右的乙。',
          references: [{ assetId: 'gate', category: 'scene', description: '窄门朝向院落。', mode: 'first_frame' }] }],
        shotBriefs: [{ id: 'D1', contextId: 'C1', summary: '甲让路，乙停在门外。' }],
      } },
      acting: { role: 'acting', revision: 1, payload: { templateVersion: 2, planVersion: 'plan', events: [
        { id: 'E1', parentShotId: 'D1', text: '甲说：“你先走。”侧身让出门口。' },
        { id: 'E2', parentShotId: 'D1', text: '乙握住门把，脚留在门外。' },
      ] } },
      cinematography: { role: 'cinematography', revision: 1, payload: { templateVersion: 2, planVersion: 'plan', actingRevision: 1,
        shots: [1, 2].map((index) => ({ id: `S${index}`, parentShotId: 'D1', eventIds: [`E${index}`], duration: 4,
          title: index === 1 ? '让路' : '停留', summary: index === 1 ? '甲侧身让路。' : '乙停在门外。',
          opening: index === 1 ? '甲在画左门内，乙在画右门外。' : '乙在画右门外握门把，甲在画左门内侧身。',
          lens: '50mm，f/4，人物清晰，院落柔化。', focus: '保持人物面部清晰。', cameraPosition: '室内距门2米，高于视线，俯拍60度。',
          framing: '中景', foreground: '无', midground: '门内甲与门外乙', background: '院落', movement: '轻微手持',
          endFraming: '甲画左，乙画右，门口空隙居中。', sound: '衣料摩擦声，风声连续。', lighting: '门外柔光照入。', lightingChange: '保持。',
        })), groups: [{ id: 'G1', shotIds: ['S1', 'S2'] }],
      } },
      art: { role: 'art', revision: 1, payload: { templateVersion: 2, assets: [{ id: 'gate', name: '院门', variant: '', view: '全貌', category: 'scene', prompt: '木质窄门与石板院落。', description: '木质窄门打开，门外是石板院落。' }] } },
    }
    for (const submission of Object.values(sources)) expect(validateSubmission(submission)).toEqual([])
    for (const url of [undefined, 'https://example.test/gate.png']) {
      const original = structuredClone(sources)
      const built = composeCrewPrompts(sources, [{ id: 'gate', title: '院门', ...(url ? { url } : {}) }])
      expect(built.issues).toEqual([])
      expect(built.units).toHaveLength(1)
      expect(built.units[0].issues).toEqual([])
      const prompt = built.units[0].prompt
      const layout = parseSwsPromptLayout(prompt)!
      expect(layout?.layoutVersion).toBe(2)
      expect(layout.timing).toHaveLength(2)
      expect(layout.sound.body).toContain(`${CREW_SOUND_POLICY_FIELD}：${CREW_SOUND_POLICY}`)
      expect(layout.sections[3].body).toContain('本段起始站位与状态 / Initial Positions & State：甲在画左门内，乙在画右门外。')
      expect(prompt).not.toContain('Opening State')
      expect(prompt).not.toContain('@首帧图片')
      expect(layout.timing[0].body.includes('首帧素材：院门（已绑定）')).toBe(Boolean(url))
      expect(layout.timing[1].body).not.toContain('首帧素材')
      expect((prompt.match(/@\[asset:/gu) ?? []).length).toBe(url ? 1 : 0)
      // Both historical opening headings identify the same three-part world layout.
      const state = CREW_WORLD_FIELDS.map(field => '- ' + field + '：门口。').join('\n')
      for (const archivedHeading of ['第一部分：本段设定', '第一部分：基础设定与本段起始状态']) {
        const archived = [archivedHeading, prompt.slice(layout.sections[0].start, layout.sections[2].start).trim(),
          '3. ' + CREW_WORLD_START, state, '4. ' + layout.sound.heading.replace(/^5\. /u, ''), layout.sound.body,
          '第二部分：逐镜描述', ...layout.timing.map(shot => shot.heading + '\n' + shot.body
            .replace(/^ {2}- 起始状态：.*\n/mu, '').replace('结束构图与状态：', '结束构图：').replace('\n- 声音细节', '\n  - 状态变化：保持站位。\n- 声音细节')),
          CREW_WORLD_END, state].join('\n\n')
        expect(parseSwsPromptLayout(archived)?.layoutVersion).toBe(3)
      }
      expect(sources).toEqual(original)
    }
  })

  it('validates the compact timed shot fields and keeps references in their own block', () => {
    const state = CREW_WORLD_FIELDS.map(field => '- ' + field + '：门边。').join('\n')
    const refs = '- @雨夜街道：石板路。\n路灯下的门口站着@林夏。\n- @[asset:https%3A%2F%2Fexample.test%2Flin] 林夏：深色雨衣。'
    const body = '- 表演：\n林夏抬眼。\n- 画面：\n眼平中景。\n- 声光：\n路灯亮着，窗外有雨声。'
    const prompt = [CREW_COMPACT_PARTS[0], state, CREW_COMPACT_PARTS[1], refs, '- 声音规则：' + CREW_SOUND_POLICY,
      CREW_COMPACT_PARTS[2], '镜头01｜0–4秒\n- 首帧素材：门边（已绑定）\n' + body, '镜头02｜4–10秒\n' + body,
      CREW_COMPACT_PARTS[3], state].join('\n\n')
    const layout = parseSwsPromptLayout(prompt)!
    expect(layout.layoutVersion).toBe(4)
    expect(layout.timing.map(shot => shot.heading)).toEqual(['镜头01｜0–4秒', '镜头02｜4–10秒'])
    expect(layout.references.body).toBe(refs)
    expect(swsSoundValid(layout)).toBe(true)
    expect(validate(prompt)).toEqual([])
    for (const change of [
      prompt.replace('4–10秒', '5–10秒'), prompt.replace('镜头02', '镜头03'), prompt.replace('- 声光：', '- 画面：'),
      prompt.replace('- 画面：\n眼平中景。', '- 画面：'), prompt.replace(CREW_SOUND_POLICY, '保持。'),
      prompt.replace('镜头02｜4–10秒', '镜头02｜4–10秒\n- 首帧素材：门边（已绑定）'),
      prompt.replace('镜头02｜4–10秒', '镜头02｜4–10秒\n- 转场：进入另一间房间。'),
      prompt.replace('- 固定空间参照：门边。', '- 固定空间参照：'),
    ]) expect(parseSwsPromptLayout(change)).toBeNull()
    const transition = prompt.replace('镜头02｜4–10秒', '镜头02｜4–10秒\n- 转场：进入另一间房间。\n' + state)
    expect(parseSwsPromptLayout(transition)?.layoutVersion).toBe(4)
    const beforeClosing = prompt.slice(0, prompt.lastIndexOf('收尾接戏') + '收尾接戏'.length)
      .replace(CREW_SOUND_POLICY, CREW_EDITABLE_SOUND_POLICY) + '\n\n'
    const changed = '- 本段变化：\n林夏（实际位置：木门内侧，动作进度：右手搭在门框上）\n  对白进度：话音刚落。'
    for (const closing of [changed, '- 本段变化：无']) {
      const current = beforeClosing + closing
      const parsed = parseSwsPromptLayout(current)!
      expect(parsed.layoutVersion).toBe(5)
      expect(parsed.sections.at(-1)?.body).toBe(closing)
      expect(swsSoundValid(parsed)).toBe(true)
      expect(validate(current)).toEqual([])
      const saved = parseFinalVideoPromptPackage(JSON.stringify(videoTemplatePackage(current)), [], 'compatible', videoTemplateAssets)!
      expect(saved.variants['30s'][0].prompt).toBe(current)
      expect(finalPromptArtifacts(saved)[0].content).toContain(current)
      expect(parseSwsPromptLayout(current.replace(CREW_EDITABLE_SOUND_POLICY, CREW_SOUND_POLICY))).toBeNull()
      expect(validate(current.replace('4–10秒', '4–11秒')).map(item => item.code)).toContain('video_unit_timing_not_local')
    }
    expect(parseSwsPromptLayout(prompt.replace(CREW_SOUND_POLICY, CREW_EDITABLE_SOUND_POLICY))).toBeNull()
    const current = beforeClosing + changed
    expect(parseSwsPromptLayout(current.replace('镜头02｜4–10秒', '镜头02｜4–10秒\n- 转场：数小时后到达门边。\n' + state))?.layoutVersion).toBe(5)
    for (const malformed of ['', '- 本段变化：', '- 本段变化：无\n现场声：雨声。', changed + '\n- 本段变化：无', state + '\n' + changed]) {
      expect(parseSwsPromptLayout(beforeClosing + malformed)).toBeNull()
    }
    expect(parseSwsPromptLayout(current.replace('- 表演：\n林夏抬眼。', '- 表演：\n林夏抬眼。\n- 本段变化：无'))).toBeNull()
    expect(parseSwsPromptLayout(current.replace('- 声光：', '- 表演：'))).toBeNull()
    expect(validate(prompt.replace('4–10秒', '4–11秒')).map(item => item.code)).toContain('video_unit_timing_not_local')
  })

  it('reads both layouts without changing saved prose or requiring a new production', () => {
    for (const [version, prompt] of [[1, videoTemplatePrompt()], [2, videoTemplateV2Prompt()]] as const) {
      const layout = parseSwsPromptLayout(prompt)!
      expect(layout.layoutVersion).toBe(version)
      expect(layout.timing).toHaveLength(2)
      expect(layout.template).toBe('video-prompt-template/v2')
      expect(validate(prompt)).toEqual([])
      const saved = JSON.stringify(videoTemplatePackage(prompt))
      const parsed = parseFinalVideoPromptPackage(saved, [], 'compatible', videoTemplateAssets)!
      expect(parsed.variants['30s'][0].prompt).toBe(prompt)
      expect(parseFinalPromptResult(saved)).toHaveProperty('variants', parsed.variants)
      expect(finalPromptArtifacts(parsed)[0].content).toContain(prompt)
    }
  })

  it('keeps reference and sound offsets exact across optional part labels and numbered headings', () => {
    const numbered = videoTemplateV2Prompt()
    const plain = numbered.split('\n').filter(line => !(VIDEO_TEMPLATE_V2_PARTS as readonly string[]).includes(line))
      .map(line => line.replace(/^\d+\. /u, '')).join('\n').trim()
    const decorated = numbered.split('\n').map(line => /^(?:第[一二]部分|\d+\. |镜头\d+)/u.test(line) ? `### ${line}` : line).join('\n')
    for (const prompt of [numbered, plain, decorated]) {
      const layout = parseSwsPromptLayout(prompt)!
      expect(layout.layoutVersion).toBe(2)
      expect(prompt.slice(layout.references.start, layout.references.end)).toContain('@雨夜街道')
      expect(prompt.slice(layout.references.end)).toMatch(/^(?:### )?(?:3\. )?现场气氛/u)
      expect(layout.sound.body).not.toContain('第二部分')
      expect(layout.timing[0].body.split('\n')[0]).toBe('- 0s–4s（4秒）')
      expect(validate(prompt)).toEqual([])
    }
  })

  it('still reads saved authored music, no effects and unchanged focus/light without rewriting history', () => {
    const prompt = videoTemplateV2Prompt([4, 6], '低音弦乐在人物停步后进入，音量低于环境声。')
    expect(swsSoundValid(parseSwsPromptLayout(prompt))).toBe(true)
    expect(validate(prompt)).toEqual([])
    expect(prompt).not.toContain('不要出现音乐')
    expect(prompt).toContain('前景：无')
    expect(parseSwsPromptLayout(videoTemplateV2Prompt([10]))?.mode).toBe('single')
  })

  it('reads the fixed policy and rejects a changed policy or a conflicting score column', () => {
    const saved = videoTemplateV2Prompt()
    const current = saved.replace(/^- 配乐 \/ Score：.*$/mu, `- ${CREW_SOUND_POLICY_FIELD}：${CREW_SOUND_POLICY}`)
    expect(swsSoundValid(parseSwsPromptLayout(current))).toBe(true)
    expect(validate(current)).toEqual([])
    expect(parseSwsPromptLayout(current.replace(CREW_SOUND_POLICY, '随意选择配乐。'))).toBeNull()
    expect(parseSwsPromptLayout(current.replace(CREW_SOUND_POLICY, `${CREW_SOUND_POLICY}\n- 配乐 / Score：弦乐铺底。`))).toBeNull()
  })

  it('allows text-only openings and only one optional hard first-frame declaration in the first shot', () => {
    const prompt = videoTemplateV2Prompt()
    expect(prompt).not.toContain('@首帧图片')
    expect(validate(prompt)).toEqual([])
    const bound = prompt.replace('  - 起幅参考：', '  - 首帧素材：门口首帧（已绑定）\n  - 起幅参考：')
    expect(parseSwsPromptLayout(bound)?.layoutVersion).toBe(2)
    expect(validate(bound)).toEqual([])
    const secondShot = prompt.indexOf('镜头02 / Shot 02：观察巷口')
    const late = prompt.slice(0, secondShot) + prompt.slice(secondShot)
      .replace('  - 起幅参考：', '  - 首帧素材：另一首帧（已绑定）\n  - 起幅参考：')
    expect(parseSwsPromptLayout(late)).toBeNull()
  })

  it.each([
    ['missing focus', (prompt: string) => prompt.replace(/^ {2}- 焦点调度：.*\n/mu, '')],
    ['empty group positions', (prompt: string) => prompt.replace(/^- 人物站位与空间关系 \/ Positions & Spatial Relationships：.*$/mu, '- 人物站位与空间关系 / Positions & Spatial Relationships：')],
    ['missing shot sound', (prompt: string) => prompt.replace(/^ {2}- 拟音\/声画关系：.*\n/mu, '')],
    ['late hard first frame', (prompt: string) => prompt.replace('镜头02 / Shot 02：观察巷口\n- 4s–10s（6秒）', '镜头02 / Shot 02：观察巷口\n- 4s–10s（6秒）\n  - 首帧绑定：画面起幅首帧参考@首帧图片')],
    ['missing textual opening', (prompt: string) => prompt.replace(/ {2}- 起幅参考：林夏[^\n]*\n/u, '')],
    ['nonconsecutive shot', (prompt: string) => prompt.replace('镜头02 / Shot 02：', '镜头03 / Shot 03：')],
    ['missing score choice', (prompt: string) => prompt.replace(/^- 配乐 \/ Score：.*\n/mu, '')],
  ])('reports structural %s without creating a replacement', (_, change) => {
    const prompt = change(videoTemplateV2Prompt())
    expect(parseSwsPromptLayout(prompt)).toBeNull()
    expect(validate(prompt).map(issue => issue.code)).toContain('video_unit_prompt_layout')
  })

  it('retains the existing mechanical time/reference and standalone checks for the new layout', () => {
    const prompt = videoTemplateV2Prompt()
    expect(validate(prompt.replace('4s–10s（6秒）', '4s–10s（3秒）')).map(issue => issue.code)).toContain('video_unit_timing_mismatch')
    expect(validate(prompt.replace('@林夏：', '@未提供人物：')).map(issue => issue.code)).toContain('video_unit_reference_unknown')
    expect(validate(prompt.replace('光影变化：保持。', '光影变化：同上一镜。')).map(issue => issue.code)).toContain('video_unit_context_leak')
  })
})
