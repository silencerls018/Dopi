import fs from 'node:fs';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { normalizeBrief } from './crewContracts';
import { validateCreativePlan, validateCreativeHandoff } from './creativeWorkflow';
import { resolveDpTiming, validateDpSchedule } from './dpFinalTiming';
import { validateCrewSubmission } from './crewSubmissionGate';
import type { CrewContractIssue, CrewKanbanTaskRow } from './crewContractTypes';

const fixture = JSON.parse(fs.readFileSync('resources/hermes-plugins/oxlyc-project-board/test_dp_timing_fixture.json', 'utf8'));
const hard = (issues: CrewContractIssue[]) => issues.filter(issue => issue.severity !== 'warning');
const marker = '\ncreative_workflow: director-acting-dp/v1\ntiming_owner: dp-final-timing/v1\ntiming_policy: integer-seconds/v1\ndelivery_policy: delivery-first/v1\ntask_kind: video_prompt';
function graph(): CrewKanbanTaskRow[] {
  const tasks: CrewKanbanTaskRow[] = [
    { id: 't_root', assignee: 'film-director', status: 'done', parents: [], body: 'stage: root_orchestration' + marker, result: JSON.stringify({ schema: 'director-plan/v1', brief: fixture.brief }) },
    { id: 't_actor', assignee: 'gaffer', status: 'done', parents: ['t_root'], body: 'stage: department_handoff' + marker, result: JSON.stringify(fixture.acting) },
    { id: 't_dp', assignee: 'cinematographer', status: 'done', parents: ['t_root', 't_actor'], body: 'stage: department_handoff' + marker, result: JSON.stringify(fixture.dp) },
    { id: 't_final', assignee: 'oxlyc-program-assembly', status: 'todo', parents: ['t_actor', 't_dp'], body: 'stage: final_synthesis\nexecution_mode: program_assembly/v1\nresult_contract: final-video-prompts/v3' + marker },
  ];
  for (const task of tasks.slice(0, 3)) {
    const value = JSON.parse(task.result!);
    const metadata = task.id === 't_root'
      ? { root_task_id: 't_root', brief_id: 't_root', brief_hash: 'brief-v1:t_root', task_kind: 'video_prompt', department_task_map: { gaffer: 't_actor', cinematographer: 't_dp' }, final_task_id: 't_final' }
      : value;
    task.runs = [{ profile: task.assignee, status: 'done', outcome: 'completed', metadata: { ...metadata, worker_session_id: 'fixture-run' } }];
  }
  return tasks;
}
function continuousVoiceover() {
  const brief = normalizeBrief({ ...structuredClone(fixture.brief), target_duration_seconds: 15 })!;
  const acting = structuredClone(fixture.acting);
  acting.total_duration = acting.cuts[0].duration = 15;
  const event = acting.cuts[0].events.find((item: { event_id: string }) => item.event_id === 'evt_line');
  event.dialogue = '';
  event.voiceover_text = '第三十天，银行账户成了废纸，运水的车队开进市区，新的产权合同在街边签下。';
  event.start_seconds = 0;
  event.end_seconds = 15;
  const dp = structuredClone(fixture.dp);
  const cut = dp.cuts[0];
  dp.total_duration = cut.duration = 15;
  cut.performance_sync[1].start_seconds = 0;
  cut.performance_sync[1].end_seconds = 15;
  cut.editorial_reason = '旁白持续，依次切到人物、手部和对方反应，动作连续推进。';
  cut.continuous_audio_event_ids = ['evt_line'];
  cut.visual_shots = ['男子呼气后望向门外。', '右手逐渐松开门把。', '门外的人看见右手垂下，保持对视。'].map(performance => ({
    duration: 5, camera: structuredClone(cut.camera), layers: structuredClone(cut.layers),
    lighting: cut.lighting, lighting_effects: cut.lighting_effects, sound: '风声持续，门把轻响。',
    continuity_in: cut.continuity_in, continuity_out: cut.continuity_out, performance,
  }));
  dp.prompt_plan.units[0].format_mode = 'controlled_multi_shot_sequence';
  return { brief, acting, dp };
}
afterEach(() => vi.unstubAllEnvs());
describe('DP final timing', () => {
  it('accepts untimed director and preserves narrative handoff fields', () => {
    const brief = normalizeBrief(structuredClone(fixture.brief))!;
    const issues: CrewContractIssue[] = [];
    validateCreativePlan(brief, issues, 't_root');
    validateCreativeHandoff(fixture.acting, 'gaffer', brief, 't_actor', issues);
    validateCreativeHandoff(fixture.dp, 'cinematographer', brief, 't_dp', issues, fixture.acting);
    expect(hard(issues)).toEqual([]);
    expect(brief.cut_plan[0].acting_focus).toBe(fixture.brief.cut_plan[0].acting_focus);
    expect(brief.performance_blocks[0].cut_id).toBe('cut_01');
    const resolved = resolveDpTiming(brief, fixture.dp);
    expect(resolved.cut_plan[0].duration).toBe(7);
    expect(resolved.prompt_plan).toEqual(fixture.dp.prompt_plan);
    expect(brief.cut_plan[0].duration).toBeUndefined();
  });
  it('does not add overlapping performance and movement time mechanically', () => {
    const dp = structuredClone(fixture.dp);
    dp.total_duration = dp.cuts[0].duration = 5;
    const issues: CrewContractIssue[] = [];
    validateCreativeHandoff(dp, 'cinematographer', normalizeBrief(fixture.brief)!, 't_dp', issues, fixture.acting);
    expect(hard(issues)).toEqual([]);
  });
  it('warns about director timing but rejects missing layers and fractional final events', () => {
    const brief = normalizeBrief({ ...fixture.brief, total_duration: 7 })!;
    const issues: CrewContractIssue[] = [];
    validateCreativePlan(brief, issues, 't_root');
    expect(issues.some(issue => issue.code === 'creative_style' && issue.severity === 'warning')).toBe(true);
    expect(hard(issues)).toEqual([]);
    const dp = structuredClone(fixture.dp);
    delete dp.cuts[0].layers;
    dp.cuts[0].performance_sync[1].end_seconds = 4.5;
    const other: CrewContractIssue[] = [];
    validateCreativeHandoff(dp, 'cinematographer', normalizeBrief(fixture.brief)!, 't_dp', other, fixture.acting);
    expect(other.some(i => i.path.includes('.layers'))).toBe(true);
    expect(other.some(i => i.message.includes('整数'))).toBe(true);
    expect(other.some(i => i.code === 'creative_difference' && i.severity === 'warning')).toBe(true);
  });
  it('preserves actual duration beyond the target and warns about compressed performance windows', () => {
    const brief=normalizeBrief({...fixture.brief,target_duration_seconds:15})!;
    const dp=structuredClone(fixture.dp);dp.total_duration=dp.cuts[0].duration=45;
    dp.cuts[0].performance_sync[1].end_seconds=4;
    const issues:CrewContractIssue[]=[];
    validateCreativeHandoff(dp,'cinematographer',brief,'t_dp',issues,fixture.acting);
    expect(hard(issues)).toEqual([]);
    expect(issues.some(issue=>issue.code==='creative_difference'&&issue.message.includes('45 秒'))).toBe(true);
    expect(issues.some(issue=>issue.code==='creative_difference'&&issue.message.includes('短于'))).toBe(true);
    expect(resolveDpTiming(brief,dp,fixture.acting).cut_plan[0].duration).toBe(45);
  });
  it('accepts three visual shots under a continuous voiceover without creating source cuts', () => {
    const { brief, acting, dp } = continuousVoiceover();
    const issues: CrewContractIssue[] = [];
    validateCreativeHandoff(dp, 'cinematographer', brief, 't_dp', issues, acting);
    expect(hard(issues)).toEqual([]);
    expect(issues.some(issue => issue.message.includes('实际视觉镜头数量'))).toBe(false);
    const resolved = resolveDpTiming(brief, dp, acting);
    expect(resolved.format_mode).toBe('controlled_multi_shot_sequence');
    expect(resolved.prompt_plan?.units).toEqual(dp.prompt_plan.units);
    expect(resolved.cut_plan.map(cut => [cut.cut_id, cut.duration])).toEqual([['cut_01', 15]]);
    expect(brief.format_mode).toBe('single_continuous_take');
    expect(dp.format_mode).toBe('single_continuous_take');
    const checked = validateCrewSubmission({ taskId: 't_dp', tasks: graph(), result: dp, metadata: {}, workerSessionId: 'worker' });
    expect(checked.ok, JSON.stringify(checked)).toBe(true);
  });
  it('preserves an intentional long single take and only warns when its editorial reason is absent', () => {
    const dp = structuredClone(fixture.dp);
    dp.total_duration = dp.cuts[0].duration = 16;
    dp.cuts[0].editorial_reason = '保持一镜让肩膀、眼神和手部变化形成完整的情绪过程。';
    const brief = normalizeBrief(fixture.brief)!;
    const issues: CrewContractIssue[] = [];
    validateDpSchedule(dp, fixture.acting, issues, 't_dp', brief);
    expect(hard(issues)).toEqual([]);
    expect(issues.some(issue => issue.path.endsWith('.editorial_reason'))).toBe(false);
    expect(resolveDpTiming(brief, dp, fixture.acting).format_mode).toBe('single_continuous_take');
    delete dp.cuts[0].editorial_reason;
    const missing: CrewContractIssue[] = [];
    validateDpSchedule(dp, fixture.acting, missing, 't_dp', brief);
    expect(hard(missing)).toEqual([]);
    expect(missing.find(issue => issue.path.endsWith('.editorial_reason'))).toMatchObject({ code: 'creative_style', severity: 'warning' });
  });
  it('uses actual visual shot counts when resolving a stale single-take unit label', () => {
    const { brief, acting, dp } = continuousVoiceover();
    dp.prompt_plan.units[0].format_mode = 'single_continuous_take';
    const issues: CrewContractIssue[] = [];
    validateDpSchedule(dp, acting, issues, 't_dp', brief);
    expect(hard(issues)).toEqual([]);
    expect(issues.find(issue => issue.message.includes('实际视觉镜头数量'))).toMatchObject({ code: 'creative_style', severity: 'warning' });
    const resolved = resolveDpTiming(brief, dp, acting);
    expect(resolved.prompt_plan?.units).toEqual([{ ...dp.prompt_plan.units[0], format_mode: 'controlled_multi_shot_sequence' }]);
    expect(dp.prompt_plan.units[0].format_mode).toBe('single_continuous_take');
  });
  it.each([[4, 5, 5], [0, 5, 10], [4.5, 5, 5.5]])('rejects malformed visual durations %j', (...durations) => {
    const { brief, acting, dp } = continuousVoiceover();
    dp.cuts[0].visual_shots.forEach((shot: { duration: number }, index: number) => { shot.duration = durations[index]; });
    const issues: CrewContractIssue[] = [];
    validateDpSchedule(dp, acting, issues, 't_dp', brief);
    expect(hard(issues).some(issue => issue.path.endsWith('.visual_shots.duration'))).toBe(true);
  });
  it.each([['missing_event'], ['evt_breath'], ['evt_line', 'evt_line']])('rejects invalid continuous audio references %j', (...eventIds) => {
    const { brief, acting, dp } = continuousVoiceover();
    dp.cuts[0].continuous_audio_event_ids = eventIds;
    const issues: CrewContractIssue[] = [];
    validateDpSchedule(dp, acting, issues, 't_dp', brief);
    expect(hard(issues).some(issue => issue.path.endsWith('.continuous_audio_event_ids'))).toBe(true);
  });
  it('requires complete visual descriptions and forbids recursive child shots', () => {
    const { brief, acting, dp } = continuousVoiceover();
    delete dp.cuts[0].visual_shots[0].camera.focus;
    dp.cuts[0].visual_shots[1].performance = '';
    dp.cuts[0].visual_shots[2].visual_shots = [];
    const issues: CrewContractIssue[] = [];
    validateDpSchedule(dp, acting, issues, 't_dp', brief);
    expect(hard(issues).map(issue => issue.path)).toEqual(expect.arrayContaining([
      'result.cuts[0].visual_shots[0].camera.focus', 'result.cuts[0].visual_shots[1].performance', 'result.cuts[0].visual_shots[2].visual_shots',
    ]));
  });
  it('allows one explicit visual shot, but prevents separated audio without a visual plan', () => {
    const { brief, acting, dp } = continuousVoiceover();
    dp.cuts[0].visual_shots = [{ ...dp.cuts[0].visual_shots[0], duration: 15 }];
    dp.prompt_plan.units[0].format_mode = 'single_continuous_take';
    const issues: CrewContractIssue[] = [];
    validateDpSchedule(dp, acting, issues, 't_dp', brief);
    expect(hard(issues)).toEqual([]);
    expect(resolveDpTiming(brief, dp, acting).format_mode).toBe('single_continuous_take');
    delete dp.cuts[0].visual_shots;
    const missing: CrewContractIssue[] = [];
    validateDpSchedule(dp, acting, missing, 't_dp', brief);
    expect(hard(missing).some(issue => issue.message.includes('重复朗读'))).toBe(true);
    dp.cuts[0].continuous_audio_event_ids = [];
    const empty: CrewContractIssue[] = [];
    validateDpSchedule(dp, acting, empty, 't_dp', brief);
    expect(hard(empty)).toEqual([]);
  });
  it.each(['0', '1'])('completes the new real graph with acceptance=%s', enabled => {
    vi.stubEnv('OXLYC_CREW_ACCEPTANCE_ENABLED', enabled);
    for (const [taskId, result] of [['t_root', { schema: 'director-plan/v1', brief: fixture.brief }], ['t_actor', fixture.acting], ['t_dp', fixture.dp]] as const) {
      const checked = validateCrewSubmission({ taskId, tasks: graph(), result, metadata: {}, workerSessionId: 'worker' });
      expect(checked.ok, JSON.stringify(checked)).toBe(true);
    }
  });
});
