import { describe, expect, it } from 'vitest';
import { graph, videoBrief, validVideoPrompt } from './crewContractTestFixtures';
import { validateCrewSubmission } from './crewSubmissionGate';
import { validateCrewFinalTask } from './crewContracts';
import { blockingForUnit, parseActorBlocking, type ActorBlockingPlan } from './actorBlocking';
import { parseFinalVideoPromptPackage } from './videoPromptPackage';
import { parseFinalPromptResult, finalPromptArtifacts, sha256Text } from './promptExport';
import { parseFinalVideoPromptsPayload } from '../../src/workbench/creation/directorPromptCanvasDelivery';
import type { CrewContractIssue } from './crewContractTypes';

const blocking: ActorBlockingPlan = { schema: 'actor-blocking/v1', scenes: [{ scene_id: '月台', geography: '钟在北墙，门在南墙',
  actors: [{ actor: '林夏', position: '门北侧一步', facing: '朝钟', gaze: '钟面' },
    { actor: '阿明', position: '南门东北侧两步', facing: '朝林夏', gaze: '林夏的脸' }] }], changes: [] };
function setup() {
  const brief = videoBrief();
  brief.blocking_plan = structuredClone(blocking);
  const input = graph(brief);
  for (const task of input.tasks) task.parents = input.links.filter(link => link.child_id === task.id).map(link => link.parent_id!);
  input.tasks.find(task => task.id === 't_root')!.body = 'stage: root_orchestration\nplan_gate: director-plan/v1\ntask_kind: video_prompt\ndelivery_policy: delivery-first/v1';
  input.tasks.find(task => task.id === 't_final')!.body += '\ndelivery_policy: delivery-first/v1';
  return input;
}
function submit(input: ReturnType<typeof setup>, taskId: string) {
  const task = input.tasks.find(task => task.id === taskId)!;
  return validateCrewSubmission({ taskId, tasks: input.tasks, result: JSON.parse(task.result!),
    metadata: structuredClone(task.runs![0].metadata) as Record<string, unknown>, workerSessionId: 'native-test-worker' });
}
function edit(input: ReturnType<typeof setup>, id: string, change: (value: ReturnType<typeof JSON.parse>) => void) {
  const task = input.tasks.find(task => task.id === id)!;
  const value = JSON.parse(task.result!); change(value); task.result = JSON.stringify(value);
}

describe('delivery-first shared contract', () => {
  it('requires current structural fields without hiding readable historical results', () => {
    for (const field of ['- 镜头与景深 / Lens & Depth of Field：', '- 人物动作与表演 / Character Action & Performance：', '  - 基础布光：']) {
      const input = setup();
      edit(input, 't_final', result => { result.variants['30s'][0].prompt = result.variants['30s'][0].prompt.split('\n').filter((line: string) => !line.startsWith(field)).join('\n'); });
      const before = input.tasks.find(task => task.id === 't_final')!.result!;
      expect(submit(input, 't_final')).toMatchObject({ ok: false, issues: expect.arrayContaining([expect.objectContaining({ code: 'video_unit_prompt_layout' })]) });
      expect(input.tasks.find(task => task.id === 't_final')!.result).toBe(before);
      expect(parseFinalPromptResult(JSON.stringify({ ...JSON.parse(before), schema: 'final-video-prompts/v2' }))).not.toBeNull();
    }
  });

  it('relocates only a real final ID mistakenly placed in the department map without dispatching unrelated art', () => {
    const input = setup();
    edit(input, 't_root', result => { result.brief.required_departments = ['cinematographer', 'gaffer']; });
    const task = input.tasks.find(t => t.id === 't_root')!;
    const metadata = structuredClone(task.runs![0].metadata) as Record<string, unknown>;
    metadata.department_task_map = { cinematographer: 't_parent_1', gaffer: 't_parent_2', final_synthesis: 't_final' };
    const checked = validateCrewSubmission({ taskId: task.id, tasks: input.tasks, result: JSON.parse(task.result!), metadata, workerSessionId: 'native-test' });
    expect(checked.ok, JSON.stringify(checked)).toBe(true);
    if (!checked.ok) throw new Error('Expected mechanical mapping correction');
    expect(checked.metadata.department_task_map).toEqual({ cinematographer: 't_parent_1', gaffer: 't_parent_2' });
    expect(checked.metadata.final_task_id).toBe('t_final');
    expect(metadata.department_task_map).toHaveProperty('final_synthesis');
    (metadata.department_task_map as Record<string, unknown>).final_synthesis = 'other-final';
    expect(validateCrewSubmission({ taskId: task.id, tasks: input.tasks, result: JSON.parse(task.result!), metadata, workerSessionId: 'native-test' }).ok).toBe(false);
  });

  it('rejects an omitted professional segment even if another CUT is complete', () => {
    for (const id of ['t_parent_1', 't_parent_2']) {
      const input = setup();
      edit(input, id, result => { result.cuts[1] = { cut_id: 'CUT_2', duration: 6, camera: { position: '' }, continuity_locks: ['不动'] }; });
      const checked = submit(input, id);
      expect(checked.ok).toBe(false);
      if (checked.ok) throw new Error('Expected missing professional segment');
      expect(checked.issues).toContainEqual(expect.objectContaining({ code: 'handoff_empty', path: 'parent.result.cuts[1]' }));
    }
  });

  it('preserves authored work and warnings through submission, export and canvas without injecting continuity data', () => {
    const input = setup();
    edit(input, 't_root', result => { result.brief.acting_direction = { schema: 'acting-direction-handoff/v2', status: 'not_applicable', not_applicable_reason: '本夹具不要求表演交接', performance_scale_score: 1, quality_check_passed: false }; });
    for (const id of ['t_root', 't_parent_1', 't_parent_2', 't_final']) {
      const checked = submit(input, id); expect(checked.ok, JSON.stringify(checked)).toBe(true);
    }
    const checked = validateCrewFinalTask(input); expect(checked.ok, JSON.stringify(checked)).toBe(true);
    const raw = input.tasks.find(task => task.id === 't_final')!.result!;
    const exported = parseFinalPromptResult(raw), canvas = parseFinalVideoPromptsPayload(raw);
    expect(exported?.schema).toBe('final-video-prompts/v3');
    if (exported?.schema !== 'final-video-prompts/v3') throw new Error('Expected video');
    expect(canvas?.variants).toEqual(exported.variants);
    expect(exported.variants['30s'][0].prompt).toBe(validVideoPrompt);
    expect(exported.variants['30s'][0].prompt).not.toContain('阿明');
    expect(exported.blocking_plan).toBeUndefined();
    expect(exported.delivery_warnings?.length).toBeGreaterThan(0);
    const md = finalPromptArtifacts(exported)[0].content;
    expect(md).toContain(validVideoPrompt);
    expect(md).not.toContain('<summary>查看提醒</summary>');
    expect(md.split('```text')[1]).not.toContain('查看提醒');
    edit(input, 't_final', result => { result.variants['30s'][0].duration_seconds = 999; });
    expect(submit(input, 't_final')).toMatchObject({ ok: false, issues: expect.arrayContaining([expect.objectContaining({ code: 'video_unit_duration' })]) });
  });

  it('keeps real native provenance, graph identity and empty output blocking', () => {
    for (const change of [
      (input: ReturnType<typeof setup>) => { input.tasks.find(t => t.id === 't_parent_1')!.runs = []; },
      (input: ReturnType<typeof setup>) => edit(input, 't_parent_1', result => { result.brief_id = 'other-root'; }),
      (input: ReturnType<typeof setup>) => edit(input, 't_final', result => { result.variants['30s'][0].prompt = ''; }),
    ]) { const input = setup(); change(input); expect(validateCrewFinalTask(input).ok).toBe(false); }
  });

  it('keeps root identity mandatory even when a result requests the advisory policy', () => {
    const input = graph();
    const task = input.tasks.find(t => t.id === 't_root')!;
    const result = JSON.parse(task.result!);
    result.brief.delivery_policy = 'delivery-first/v1'; result.brief.brief_id = 'another-root';
    task.result = JSON.stringify(result);
    expect(validateCrewFinalTask(input).ok).toBe(false);
  });

  it('keeps pending references advisory while preserving authored dialogue and source identity', () => {
    const input = setup();
    edit(input, 't_final', result => {
      result.shots[0].audible_speaker = '林夏'; result.variants['30s'][0].audible_speaker = '林夏';
      result.variants['30s'][0].prompt = result.variants['30s'][0].prompt.replace('@雨夜月台场景：', '@待补场景：').replace('持续的雨声与远处车轮声。', '林夏：“我就看看。”');
    });
    const before = input.tasks.find(task => task.id === 't_final')!.result!;
    const checked = submit(input, 't_final'); expect(checked.ok, JSON.stringify(checked)).toBe(true);
    if (!checked.ok) throw new Error('Expected authored delivery');
    expect((checked.result.variants as Record<string, Array<{ prompt: string }>>)['30s'][0].prompt).toBe(JSON.parse(before).variants['30s'][0].prompt);
    expect(JSON.stringify(checked.result)).not.toContain('林夏音色参考');
    expect(input.tasks.find(task => task.id === 't_final')!.result).toBe(before);
  });

  it('carries authored narration through export and canvas without inventing an actor or audio node', () => {
    const input = setup();
    edit(input, 't_final', result => {
      result.shots[0].audible_speaker = '旁白'; result.variants['30s'][0].audible_speaker = '旁白';
      result.variants['30s'][0].prompt = result.variants['30s'][0].prompt.replace('持续的雨声与远处车轮声。', '旁白：“夜色降临。”');
    });
    const checked = submit(input, 't_final'); expect(checked.ok, JSON.stringify(checked)).toBe(true);
    if (!checked.ok) throw new Error('Expected narrated delivery');
    const raw = JSON.stringify(checked.result), exported = parseFinalPromptResult(raw), canvas = parseFinalVideoPromptsPayload(raw);
    expect(exported?.schema).toBe('final-video-prompts/v3');
    if (exported?.schema !== 'final-video-prompts/v3') throw new Error('Expected video');
    expect(canvas?.variants).toEqual(exported.variants);
    expect(canvas?.variants['30s'][0].prompt).toContain('旁白：“夜色降临。”');
    expect(canvas?.variants['30s'][0].prompt).not.toContain('@旁白');
    expect(canvas?.variants['30s'][0].prompt).not.toContain('旁白：位置=');
    expect(finalPromptArtifacts(exported)).toHaveLength(1);
  });

  it('applies an authorized prose revision and retains it on the next revision without altering history', () => {
    const input = setup();
    for (const task of input.tasks) task.project_id = 'project-1';
    const checked = submit(input, 't_final');
    if (!checked.ok) throw new Error(JSON.stringify(checked));
    const source = input.tasks.find(task => task.id === 't_final')!;
    source.result = JSON.stringify(checked.result);
    const original = source.result;
    function revision(id: string, previousId: string, result: unknown) {
      const previous = input.tasks.find(task => task.id === previousId)!;
      const hash = sha256Text(previous.result!);
      const request = { schema: 'crew-user-rework-request/v1', origin_role: 'screenwriter', origin_work_completed: true,
        redispatch_origin_role: 'forbidden', request_id: id, message_id: id, user_request: '落实编剧的新站位', department_proposal: '林夏走到钟下，阿明原地。' };
      input.tasks.push({ id, project_id: 'project-1', assignee: 'film-director', created_by: 'oxlyc-user-revision-coordinator', status: 'done',
        parents: [previousId], body: `crew-user-rework/v1 project_id=project-1 source_task_id=${previousId} source_result_hash=${hash}\nstage: final_synthesis\nrevision_request_json: ${JSON.stringify(request)}`,
        result: JSON.stringify(result), runs: [{ profile: 'film-director', status: 'done', outcome: 'completed', metadata: {
          worker_session_id: id, revision_schema: 'crew-user-rework/v1', source_final_task_id: previousId, source_result_hash: hash,
          origin_role: 'screenwriter', language: 'zh-CN',
        } }] });
      return submit(input, id);
    }
    const changed = structuredClone(checked.result);
    const variants = changed.variants as Record<string, Array<{ prompt: string }>>;
    variants['30s'][0].prompt = variants['30s'][0].prompt.replaceAll('林夏站在街口', '林夏站在北墙钟下');
    const first = revision('t_revision1', source.id, changed);
    expect(first.ok, JSON.stringify(first)).toBe(true);
    if (!first.ok) throw new Error('Expected authorized revision');
    input.tasks.find(task => task.id === 't_revision1')!.result = JSON.stringify(first.result);
    const next = structuredClone(first.result);
    expect(JSON.stringify(next)).toContain('北墙钟下');
    const second = revision('t_revision2', 't_revision1', next);
    expect(second.ok, JSON.stringify(second)).toBe(true);
    if (!second.ok) throw new Error('Expected inherited revision');
    expect(second.result.variants).toEqual(changed.variants);
    expect(JSON.stringify(second.result)).toContain('北墙钟下');
    expect(source.result).toBe(original);
  });
});

describe('world-space actor continuity', () => {
  const cuts = [{ cut_id: 'CUT_1', duration: 4 }, { cut_id: 'CUT_2', duration: 6 }];
  it('keeps positions across a reverse angle; updates only an explicit movement', () => {
    const plan = structuredClone(blocking);
    expect(blockingForUnit(plan, cuts, ['CUT_1']).end).toBe(blockingForUnit(plan, cuts, ['CUT_2']).start);
    plan.changes = [{ cut_id: 'CUT_1', moves: [{ actor: '林夏', action: '走到钟下', position: '北墙钟下' }] }];
    const first = blockingForUnit(plan, cuts, ['CUT_1']);
    const second = blockingForUnit(plan, cuts, ['CUT_2']);
    expect(first.end).toBe(second.start);
    expect(first.movement).toContain('起点：门北侧一步；到达位置：北墙钟下');
    expect(second.start).toContain('位置=北墙钟下');
    expect(second.start).toContain('身体朝向=朝钟');
    expect(second.start).toContain('阿明：位置=南门东北侧两步');
  });
  it('requires a concrete move for a changed position and rejects unknown actors/cuts', () => {
    for (const change of [
      { cut_id: 'CUT_1', moves: [{ actor: '林夏', position: '北墙钟下' }] },
      { cut_id: 'CUT_9', moves: [{ actor: '林夏', action: '走过去', position: '北墙钟下' }] },
      { cut_id: 'CUT_1', moves: [{ actor: '陌生人', action: '走过去', position: '北墙钟下' }] },
    ]) { const issues: CrewContractIssue[] = []; expect(parseActorBlocking({ ...blocking, changes: [change] }, cuts, issues, 't')).toBeNull(); }
    const input = setup();
    edit(input, 't_root', result => { result.brief.performance_required = true; delete result.brief.blocking_plan; });
    expect(submit(input, 't_root')).toMatchObject({ ok: false, issues: expect.arrayContaining([expect.objectContaining({ code: 'actor_blocking' })]) });
  });
  it('retains the last position when returning to a scene', () => {
    const plan = structuredClone(blocking);
    plan.scenes.push({ scene_id: '站外', geography: '公交站在广场南端', actors: [] });
    plan.changes = [
      { cut_id: 'CUT_1', moves: [{ actor: '林夏', action: '走到钟下', position: '北墙钟下' }] },
      { cut_id: 'CUT_2', scene_id: '站外' }, { cut_id: 'CUT_3', scene_id: '月台' },
    ];
    const before = JSON.stringify(plan);
    const returned = blockingForUnit(plan, [...cuts, { cut_id: 'CUT_3', duration: 5 }], ['CUT_3']);
    expect(returned.start).toContain('位置=北墙钟下');
    expect(returned.start).toContain('阿明：位置=南门东北侧两步');
    const emptyOpening = blockingForUnit(plan, [...cuts, { cut_id: 'CUT_3', duration: 5 }], ['CUT_2', 'CUT_3']);
    expect(emptyOpening.start).toBe('');
    expect(emptyOpening.geography).toBe('公交站在广场南端');
    expect(emptyOpening.movement).toContain('6秒，转至钟在北墙');
    expect(JSON.stringify(plan)).toBe(before);
  });
  it('keeps historical world plans readable and excludes them from new current envelopes', () => {
    const input = setup(), current = JSON.parse(input.tasks.find(task => task.id === 't_final')!.result!);
    const saved = { ...current, schema: 'final-video-prompts/v2', blocking_plan: blocking };
    const before = JSON.stringify(saved);
    expect(parseFinalPromptResult(before)).toMatchObject(saved);
    expect(parseFinalVideoPromptsPayload(before)).toBeNull();
    const issues: CrewContractIssue[] = [];
    expect(parseFinalVideoPromptPackage(JSON.stringify({ ...current, blocking_plan: blocking }), issues, 't')).toBeNull();
    expect(issues.map(issue => issue.code)).toContain('video_result_schema');
    expect(JSON.stringify(saved)).toBe(before);
  });
});
