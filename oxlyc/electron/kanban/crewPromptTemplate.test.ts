import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { briefRecord, normalizeBrief } from './crewContracts'
import type { CrewContractIssue, CrewKanbanTaskRow } from './crewContractTypes'
import { validateCreativePlan, validateCreativeHandoff } from './creativeWorkflow'
import { CREW_PROMPT_TEMPLATE, crewTemplateProseHasDependency } from './crewPromptTemplate'
import { resolveDpTiming } from './dpFinalTiming'
import { validateCrewSubmission } from './crewSubmissionGate'
import { parseFinalVideoPromptPackage, type VideoPromptPackageIssue } from './videoPromptPackage'
import { parseSwsPromptLayout } from './swsPromptLayout'

const base = JSON.parse(fs.readFileSync('resources/hermes-plugins/oxlyc-project-board/test_dp_timing_fixture.json', 'utf8'))
function fixture() {
  const value = structuredClone(base)
  value.brief.prompt_template = { schema: CREW_PROMPT_TEMPLATE, contexts: [{
    context_id: 'door', cut_ids: ['cut_01'], scene_summary: '男子在门口回应来人，说完后松开门把。',
    references: [
      { category: 'scene', tag: '@门口场景', description: '木门朝向室外道路，门框两侧墙面粗糙，门内光线昏暗。' },
      { category: 'character', tag: '@男子', description: '男子穿着深色外套，右手握门把，脸朝向门外。' },
    ],
    environment: { air_weather: '空气清透，门外细雨斜落。', scene_elements: '路面积水映出灯光，门框边缘留有水迹。', foreground_layers: '门框作为虚化前景，男子在中景，道路在后景。' },
    spatial: { positions: '男子站在门内，右手握住门把，来人停在门外。', axis: '机位位于人物连线靠室内的一侧。', eyelines: '男子看向门外来人，视线在屏幕右侧平视。' },
    sound: { continuous_ambience: '门外持续传来细微雨声。' },
  }] }
  value.dp.prompt_plan.units = [{ shot_ids: ['cut_01'], context_id: 'door', format_mode: 'single_continuous_take' }]
  value.dp.cuts[0].camera.optics = '50mm镜头，浅景深，侧脸清晰，门框虚化。'
  value.dp.cuts[0].camera.end_framing = '右手垂在身侧的近景，门框停在画面右侧。'
  value.dp.cuts[0].lighting_effects = '暖色柔侧光稳定保持，冷色轮廓光分离肩部与暗背景。'
  delete value.dp.cuts[0].atmosphere
  return value
}

const marker = '\ncreative_workflow: director-acting-dp/v1\ntiming_owner: dp-final-timing/v1\ntiming_policy: integer-seconds/v1\ndelivery_policy: delivery-first/v1\ntask_kind: video_prompt\nprompt_template_schema: video-prompt-template/v2'
function graph(value = fixture()): CrewKanbanTaskRow[] {
  const tasks: CrewKanbanTaskRow[] = [
    { id: 't_root', assignee: 'film-director', status: 'done', parents: [], body: 'stage: root_orchestration' + marker, result: JSON.stringify({ schema: 'director-plan/v1', brief: value.brief }) },
    { id: 't_actor', assignee: 'gaffer', status: 'done', parents: ['t_root'], body: 'stage: department_handoff' + marker, result: JSON.stringify(value.acting) },
    { id: 't_dp', assignee: 'cinematographer', status: 'done', parents: ['t_root', 't_actor'], body: 'stage: department_handoff' + marker, result: JSON.stringify(value.dp) },
    { id: 't_final', assignee: 'oxlyc-program-assembly', status: 'todo', parents: ['t_actor', 't_dp'], body: 'stage: final_synthesis\nexecution_mode: program_assembly/v1\nresult_contract: final-video-prompts/v3' + marker },
  ]
  for (const task of tasks.slice(0, 3)) {
    const metadata = task.id === 't_root'
      ? { root_task_id: 't_root', brief_id: 't_root', brief_hash: 'brief-v1:t_root', task_kind: 'video_prompt', department_task_map: { gaffer: 't_actor', cinematographer: 't_dp' }, final_task_id: 't_final' }
      : JSON.parse(task.result!)
    task.runs = [{ profile: task.assignee, status: 'done', outcome: 'completed', metadata: { ...metadata, worker_session_id: 'fixture-run' } }]
  }
  return tasks
}
afterEach(() => vi.unstubAllEnvs())

describe('role-owned prompt-template protocol', () => {
  it('keeps director-authored columns through brief normalization and DP timing resolution', () => {
    const value = fixture(), root = graph(value)[0]
    const brief = normalizeBrief(briefRecord(root)!)!
    expect(brief.prompt_template_required).toBe(true)
    expect(brief.prompt_template).toEqual(value.brief.prompt_template)
    const resolved = resolveDpTiming(brief, value.dp, value.acting)
    expect(resolved.prompt_template).toEqual(value.brief.prompt_template)
    expect(resolved.cut_plan[0].duration).toBe(7)
    expect(brief.cut_plan[0].duration).toBeUndefined()
    const issues: CrewContractIssue[] = []
    validateCreativePlan(brief, issues, root.id)
    validateCreativeHandoff(value.dp, 'cinematographer', brief, 't_dp', issues, value.acting)
    expect(issues.filter(issue => issue.severity !== 'warning')).toEqual([])
    expect(value.dp.prompt_plan.units[0]).toEqual({ shot_ids: ['cut_01'], context_id: 'door', format_mode: 'single_continuous_take' })
  })

  it.each(['0', '1'])('accepts actual director/acting/DP task graph with acceptance=%s', enabled => {
    vi.stubEnv('OXLYC_CREW_ACCEPTANCE_ENABLED', enabled)
    const value = fixture()
    for (const [taskId, result] of [['t_root', { schema: 'director-plan/v1', brief: value.brief }], ['t_actor', value.acting], ['t_dp', value.dp]] as const) {
      const checked = validateCrewSubmission({ taskId, tasks: graph(value), result, metadata: {}, workerSessionId: 'protocol-worker' })
      expect(checked.ok, JSON.stringify(checked)).toBe(true)
    }
  })

  it.each(['0', '1'])('enforces the application-owned new-template marker with acceptance=%s', enabled => {
    vi.stubEnv('OXLYC_CREW_ACCEPTANCE_ENABLED', enabled)
    const value = fixture()
    delete value.brief.prompt_template
    const checked = validateCrewSubmission({ taskId: 't_root', tasks: graph(value),
      result: { schema: 'director-plan/v1', brief: value.brief }, metadata: {}, workerSessionId: 'protocol-worker' })
    expect(checked.ok, JSON.stringify(checked)).toBe(false)
    if (!checked.ok) expect(checked.issues).toContainEqual(expect.objectContaining({ path: 'brief.prompt_template' }))
  })

  const legacyPrompt = [
    '## 模块一：一镜到底形式/Single Take',
    '### 一镜到底硬性约束/Single Take Strict Constraints\n连续拍摄到右手落下。',
    '### 参考引用/References\n- 场景：@门口场景，说明：门内较暗，木门通向屋外道路。\n- 人物：@男子，说明：男子穿深色外套，右手握住门把。',
    '### 剧情概述/Logline\n男子回应来人，说完后松开门把。',
    '### 声音设计/Sound Design\n持续的雨声。男子说：“我不会走。”',
    '### 空间关系/Spatial Blocking\n男子站在门内，来人在门外。',
    '### 动作调度/Subject Choreography\n男子说完话后右手垂下。',
    '### 镜头设计/Camera & Cinematography\n- 镜头时长/Duration：[00:00 - 00:07（7 秒）]\n中景随手下摇，柔侧光稳定保持。',
  ].join('\n\n')
  const legacyPackage = () => ({
    schema: 'final-video-prompts/v3', script_title: '门口', first_actor: '男子', staging_assets: [],
    shots: [{ shot_id: 'cut_01', duration_seconds: 7, audible_speaker: '男子' }],
    variants: { '30s': [{ unit_id: '30s-001', shot_ids: ['cut_01'], duration_seconds: 7,
      audible_speakers: ['男子'], prompt: legacyPrompt }] },
  })
  it.each(['0', '1'])('rejects old SWS final output for new roots without a historical compatibility path, acceptance=%s', enabled => {
    vi.stubEnv('OXLYC_CREW_ACCEPTANCE_ENABLED', enabled)
    expect(parseSwsPromptLayout(legacyPrompt)?.template).toBeUndefined()
    const input = { taskId: 't_final', result: legacyPackage(), metadata: { assembly_engine: 'oxlyc-program-assembly/v1' }, workerSessionId: 'program:t_final' }
    const rejected = validateCrewSubmission({ ...input, tasks: graph() })
    expect(rejected.ok, JSON.stringify(rejected)).toBe(false)
    if (!rejected.ok) expect(rejected.issues).toContainEqual(expect.objectContaining({ path: 'finalTask.result.variants.30s[0].prompt' }))
    const oldTasks = graph(structuredClone(base))
    for (const task of oldTasks) task.body = task.body?.replace('\nprompt_template_schema: video-prompt-template/v2', '')
    const accepted = validateCrewSubmission({ ...input, tasks: oldTasks })
    expect(accepted.ok, JSON.stringify(accepted)).toBe(false)
  })

  it.each([
    ['scene reference', (value: ReturnType<typeof fixture>) => value.brief.prompt_template.contexts[0].references.shift(), 'references'],
    ['environment foreground', (value: ReturnType<typeof fixture>) => delete value.brief.prompt_template.contexts[0].environment.foreground_layers, 'foreground_layers'],
    ['director axis', (value: ReturnType<typeof fixture>) => delete value.brief.prompt_template.contexts[0].spatial.axis, 'axis'],
    ['cut coverage', (value: ReturnType<typeof fixture>) => value.brief.prompt_template.contexts[0].cut_ids.push('extra'), 'contexts'],
  ])('rejects a missing or invalid director %s', (_, change, suffix) => {
    const value = fixture(); change(value)
    const issues: CrewContractIssue[] = []
    validateCreativePlan(normalizeBrief(value.brief)!, issues, 't_root')
    expect(issues.some(issue => issue.path.endsWith(suffix)), JSON.stringify(issues)).toBe(true)
  })

  it.each([
    ['unknown context', (value: ReturnType<typeof fixture>) => value.dp.prompt_plan.units[0].context_id = 'unknown', 'context_id'],
    ['missing optics', (value: ReturnType<typeof fixture>) => delete value.dp.cuts[0].camera.optics, 'optics'],
    ['missing end framing', (value: ReturnType<typeof fixture>) => delete value.dp.cuts[0].camera.end_framing, 'end_framing'],
    ['missing light state', (value: ReturnType<typeof fixture>) => delete value.dp.cuts[0].lighting_effects, 'lighting_effects'],
  ])('rejects DP %s without requiring old global prose', (_, change, suffix) => {
    const value = fixture(); change(value)
    const issues: CrewContractIssue[] = []
    validateCreativeHandoff(value.dp, 'cinematographer', normalizeBrief(value.brief)!, 't_dp', issues, value.acting)
    expect(issues.some(issue => issue.path.endsWith(suffix)), JSON.stringify(issues)).toBe(true)
    expect(issues.some(issue => /logline|spatial|ambience|references|atmosphere/u.test(issue.path))).toBe(false)
  })

  it.each([
    ['director summary', (value: ReturnType<typeof fixture>) => value.brief.prompt_template.contexts[0].scene_summary = '摄影指导在导演的基准下安排画面。', 'scene_summary'],
    ['director foreground', (value: ReturnType<typeof fixture>) => value.brief.prompt_template.contexts[0].environment.foreground_layers = '承接上一镜的树枝前景。', 'foreground_layers'],
    ['reference description', (value: ReturnType<typeof fixture>) => value.brief.prompt_template.contexts[0].references[0].description = '美术指导负责生成本场景。', 'description'],
    ['camera optics', (value: ReturnType<typeof fixture>) => value.dp.cuts[0].camera.optics = '遵循导演要求使用长焦。', 'optics'],
    ['camera movement', (value: ReturnType<typeof fixture>) => value.dp.cuts[0].camera.movement = '承接之前的表演缓慢推进。', 'movement'],
    ['lighting change', (value: ReturnType<typeof fixture>) => value.dp.cuts[0].lighting_effects = '摄影指导根据导演要求调整光源。', 'lighting_effects'],
    ['shot sound', (value: ReturnType<typeof fixture>) => value.dp.cuts[0].sound = '上一镜的枪声继续。', 'sound'],
  ])('rejects workflow/context instructions early in %s', (_, change, suffix) => {
    const value = fixture(); change(value)
    const brief = normalizeBrief(value.brief)!, issues: CrewContractIssue[] = []
    validateCreativePlan(brief, issues, 't_root')
    validateCreativeHandoff(value.dp, 'cinematographer', brief, 't_dp', issues, value.acting)
    expect(issues).toContainEqual(expect.objectContaining({ path: expect.stringMatching(new RegExp(`\\.${suffix}$`)),
      message: expect.stringMatching(/岗位关系|上一镜/u) }))
  })

  it('allows a director character and a visible camera as literal scene content', () => {
    const value = fixture()
    value.brief.prompt_template.contexts[0].scene_summary = '名叫导演的男子在门口停下，摄影机摆在门边。'
    value.dp.cuts[0].camera.framing = '中景，男子在左侧，前景摄影机位于右侧。'
    const issues: CrewContractIssue[] = [], brief = normalizeBrief(value.brief)!
    validateCreativePlan(brief, issues, 't_root')
    validateCreativeHandoff(value.dp, 'cinematographer', brief, 't_dp', issues, value.acting)
    expect(issues.filter(issue => issue.severity !== 'warning')).toEqual([])
  })

  it('allows DP sound triggers to quote the exact dialogue including otherwise forbidden words', () => {
    const value = fixture(), dialogue = '摄影指导让我承接上一镜。'
    value.brief.performance_blocks[0].text = dialogue
    value.acting.cuts[0].events[1].dialogue = dialogue
    value.acting.cuts[0].performance = `男子：“${dialogue}”声音放低，句尾停住，右手松开门把。`
    value.dp.cuts[0].sound = `男子说完“${dialogue}”之后，门把发出轻响。`
    const brief = normalizeBrief(value.brief)!, issues: CrewContractIssue[] = []
    validateCreativePlan(brief, issues, 't_root')
    validateCreativeHandoff(value.acting, 'gaffer', brief, 't_actor', issues)
    validateCreativeHandoff(value.dp, 'cinematographer', brief, 't_dp', issues, value.acting)
    expect(issues.filter(issue => issue.severity !== 'warning')).toEqual([])
    expect(value.acting.cuts[0].events[1].dialogue).toBe(dialogue)
  })

  const python = process.env.OXLYC_HERMES_PYTHON || [
    path.resolve('../.runtime/hermes-venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'),
    path.join(process.env.USERPROFILE || '', '.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe'),
  ].find(candidate => fs.existsSync(candidate))
  it.skipIf(!python)('keeps TS source prose checks aligned with real Python without banning literal camera/director content', () => {
    const sources = ['摄影指导在导演的基准下推进。', '表演指导安排台词。', '美术指导负责窗帘。',
      '根据导演要求加强前景。', '遵循导演设计布光。', '承接上一镜。', '承接之前的表演。',
      '导演走进舞台。', '前景摄影机占据右侧。', '名叫导演的男子站在门口。', '暖色侧光稳定保持。',
      '男子说完“摄影指导让我承接上一镜。”后响起雷声。', '男子说完"承接之前的表演。"后门把轻响。',
      '男子说完“我不会走。”后，摄影指导调整机位。']
    const script = ['import json,sys', 'sys.path.insert(0,sys.argv[1])', 'import crew_template', 'values=json.load(sys.stdin)', 'result=[]',
      'for value in values:', ' try:', '  crew_template.prose(value,"test")', '  result.append(False)',
      ' except ValueError:', '  result.append(True)', 'json.dump(result,sys.stdout)'].join('\n')
    const result = spawnSync(python!, ['-c', script, path.resolve('resources/hermes-plugins/oxlyc-project-board')],
      { input: JSON.stringify(sources), encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
    expect(result.status, result.stderr).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual(sources.map(source => crewTemplateProseHasDependency(source)))
  })

  it.skipIf(!python).each(['我不会走。', '摄影指导让我承接上一镜。'])('passes real Python output and preserves exact dialogue “%s” through final submission', dialogue => {
    const value = fixture()
    value.brief.performance_blocks[0].text = dialogue
    value.acting.cuts[0].events[1].dialogue = dialogue
    value.acting.cuts[0].performance = `男子：“${dialogue}”声音放低，句尾停住，右手松开门把。`
    value.dp.cuts[0].sound = `男子说完“${dialogue}”后，门把轻响。`
    const script = [
      'import json,sys', 'sys.path.insert(0,sys.argv[1])', 'import crew_dp_timing',
      'v=json.load(sys.stdin)', 'b,a,d=v["brief"],v["acting"],v["dp"]',
      'p=crew_dp_timing.render(b,a,d,["cut_01"],lambda x:x)',
      'result={"schema":"final-video-prompts/v3","script_title":"门口","first_actor":"男子","staging_assets":[],',
      '"shots":[{"shot_id":"cut_01","duration_seconds":7,"audible_speaker":"男子"}],',
      '"variants":{"30s":[{"unit_id":"30s-001","shot_ids":["cut_01"],"duration_seconds":7,"audible_speakers":["男子"],"prompt":p}]}}',
      'json.dump(result,sys.stdout,ensure_ascii=False)',
    ].join('\n')
    const rendered = spawnSync(python!, ['-c', script, path.resolve('resources/hermes-plugins/oxlyc-project-board')],
      { input: JSON.stringify(value), encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
    expect(rendered.status, rendered.stderr).toBe(0)
    const raw = JSON.parse(rendered.stdout)
    const prompt = raw.variants['30s'][0].prompt
    expect(parseSwsPromptLayout(prompt)?.template).toBe(CREW_PROMPT_TEMPLATE)
    expect(prompt).toContain(value.brief.prompt_template.contexts[0].environment.foreground_layers)
    expect(prompt).toContain(`男子：“${dialogue}”`)
    expect(prompt).toContain('0s–7s（7秒）')
    expect(prompt).toContain('50mm镜头')
    const assets = value.brief.prompt_template.contexts[0].references.map((reference: Record<string, string>, index: number) => ({
      asset_id: `asset-${index}`, name: reference.tag.slice(1), reference_tag: reference.tag,
      asset_type: reference.category as 'scene' | 'character', shot_ids: ['cut_01'],
    }))
    const issues: VideoPromptPackageIssue[] = []
    expect(parseFinalVideoPromptPackage(rendered.stdout, issues, 'rendered', assets)?.variants['30s'][0].prompt).toBe(prompt)
    expect(issues.filter(issue => issue.severity !== 'warning')).toEqual([])
    for (const enabled of ['0', '1']) {
      vi.stubEnv('OXLYC_CREW_ACCEPTANCE_ENABLED', enabled)
      const checked = validateCrewSubmission({ taskId: 't_final', tasks: graph(value), result: raw,
        metadata: { assembly_engine: 'oxlyc-program-assembly/v1' }, workerSessionId: 'program:t_final' })
      expect(checked.ok, JSON.stringify(checked)).toBe(true)
    }
  })
})


describe('flexible delivery with latest authored content', () => {
  it.each(['0', '1'])('continues changed dialogue with visible warnings, acceptance=%s', enabled => {
    vi.stubEnv('OXLYC_CREW_ACCEPTANCE_ENABLED', enabled)
    const value = fixture()
    value.acting.cuts[0].performance = '男子说：“我现在要走。”右手松开门把。'
    const tasks = graph(value)
    const checked = validateCrewSubmission({ taskId: 't_actor', tasks, result: value.acting,
      metadata: {}, workerSessionId: 'latest-worker' })
    expect(checked.ok, JSON.stringify(checked)).toBe(true)
    if (!checked.ok) throw new Error('Expected latest delivery')
    expect((checked.result.cuts as typeof value.acting.cuts)[0].performance).toBe(value.acting.cuts[0].performance)
    expect(checked.metadata.delivery_warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'creative_difference', severity: 'warning' }),
    ]))
    delete value.acting.cuts[0].performance
    expect(validateCrewSubmission({ taskId: 't_actor', tasks, result: value.acting,
      metadata: {}, workerSessionId: 'latest-worker' }).ok).toBe(false)
  })

  it('accepts punctuation in actual asset names without renaming', () => {
    const value = fixture()
    value.brief.prompt_template.contexts[0].references[0].tag = '@走廊｜场景（白天）'
    const issues: CrewContractIssue[] = []
    validateCreativePlan(normalizeBrief(value.brief)!, issues, 't_root')
    expect(issues.filter(issue => issue.severity !== 'warning')).toEqual([])
    expect(value.brief.prompt_template.contexts[0].references[0].tag).toBe('@走廊｜场景（白天）')
  })
})
